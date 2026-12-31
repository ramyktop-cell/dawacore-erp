import { IsNumber, IsString, Matches, Max, MaxLength, Min } from 'class-validator';

export class LensOptions {
  @IsString() @Matches(/\S/) @MaxLength(60) type: string;
  @IsNumber({maxDecimalPlaces:3}) @Min(1) @Max(3) index: number;
  @IsString() @Matches(/\S/) @MaxLength(60) coating: string;
  @IsString() @Matches(/\S/) @MaxLength(60) color: string;
}

export function categoryKind(value:string) {
  const category = value.toLowerCase().replace(/[أإآ]/g,'ا').replace(/ـ/g,'');
  if (/لاصق|contact|محلول|اكسسوار|accessor/.test(category)) return 'other';
  const frame = /اطار|فريم|\bframes?\b/.test(category);
  const lens = /عدس|\blens(?:es)?\b/.test(category);
  return frame === lens ? 'unknown' : frame ? 'frame' : 'lens';
}
