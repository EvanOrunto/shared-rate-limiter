/**
 * Runs inside Redis, where nothing else can happen between reading and writing.
 * With GET and SET from our side, two servers could both read "one left" and both allow a request.
 *
 * The clock is Redis's own, so servers with different clocks still agree.
 * It checks every limit first and writes only if all the enforced ones pass:
 * a request refused by one limit must not use up another.
 *
 * KEYS: one per limit. ARGV: interval, tolerance, cost and "1" if enforced, for each key.
 * Returns: within limit, remaining and wait in microseconds, for each key.
 */
export const CHECK_LUA = `
local time = redis.call('TIME')
local now = tonumber(time[1]) * 1000000 + tonumber(time[2])
local result, bookings, refused = {}, {}, false

for i, key in ipairs(KEYS) do
  local interval = tonumber(ARGV[4 * i - 3])
  local tolerance = tonumber(ARGV[4 * i - 2])
  local cost = tonumber(ARGV[4 * i - 1])
  local enforced = ARGV[4 * i] == '1'

  local start = math.max(tonumber(redis.call('GET', key) or 0), now)
  local next_free_at = start + cost * interval
  local wait = next_free_at - tolerance - now
  local within = wait <= 0

  if within then
    bookings[#bookings + 1] = { key, next_free_at }
  else
    next_free_at = start
    refused = refused or enforced
  end
  result[#result + 1] = within and 1 or 0
  result[#result + 1] = math.max(0, math.floor((tolerance - (next_free_at - now)) / interval))
  result[#result + 1] = string.format('%.0f', math.max(0, wait))
end

if not refused then
  for _, booking in ipairs(bookings) do
    local lifetime_ms = math.ceil((booking[2] - now) / 1000)
    redis.call('SET', booking[1], string.format('%.0f', booking[2]), 'PX', lifetime_ms)
  end
end
return result
`;
