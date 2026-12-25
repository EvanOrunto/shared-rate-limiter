import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayNotEmpty, ArrayUnique, IsArray, IsInt, IsString, Length, Max, Min, ValidateNested } from 'class-validator';

export class LimitDto {
  @IsString() @Length(1, 50)
  readonly policy!: string;

  @IsString() @Length(1, 200)
  readonly subject!: string;

  /** 0 is what proto3 sends for "not set". */
  @IsInt() @Min(0) @Max(1_000_000)
  readonly cost!: number;
}

export class CheckDto {
  // Asking twice for one policy and subject would read the same number twice and count it once.
  @IsArray() @ArrayNotEmpty() @ArrayMaxSize(5)
  @ArrayUnique(({ policy, subject }: LimitDto) => JSON.stringify([policy, subject]))
  @ValidateNested({ each: true }) @Type(() => LimitDto)
  readonly limits!: readonly LimitDto[];
}
