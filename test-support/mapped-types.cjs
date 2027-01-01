/**
 * Pengganti minimal `@nestjs/mapped-types` (ESM-only, tidak dapat di-require jest 29)
 * untuk lingkungan pengujian: PartialType cukup mewarisi metadata DTO asal.
 */
function PartialType(classRef) {
  class PartialDto {}
  for (const key of Object.keys(classRef.prototype ?? {})) {
    PartialDto.prototype[key] = classRef.prototype[key];
  }
  Object.getOwnPropertyNames(classRef.prototype ?? {}).forEach((key) => {
    if (key !== 'constructor') PartialDto.prototype[key] = classRef.prototype[key];
  });
  return PartialDto;
}
module.exports = { PartialType };
