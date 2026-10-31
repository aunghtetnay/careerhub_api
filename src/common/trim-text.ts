import { Transform } from 'class-transformer';

/** Trims a free-text name at the DTO boundary. Registration accepted a name
 * of three spaces, because `@MinLength(2)` counts characters and a space is
 * one. Trimming first makes the length rule mean what it reads as. */
export const TrimText = () =>
  Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value));
