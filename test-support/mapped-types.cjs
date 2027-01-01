/**
 * Pengganti sinkron untuk `@nestjs/mapped-types` (ESM-only, tidak dapat di-require jest 29).
 * Meniru `PartialType` asli: mewarisi metadata validasi class-validator dan transformasi
 * class-transformer dari DTO asal, lalu membuat setiap properti opsional.
 * @nestjs/mapped-types di-mapper ke berkas ini hanya untuk jest; build tetap memakai paket asli.
 */
const { getMetadataStorage, IsOptional } = require('class-validator');
const { defaultMetadataStorage } = require('class-transformer/cjs/storage');

/**
 * Membuat DTO turunan dengan seluruh properti induk bersifat opsional.
 * @param {Function} classRef - DTO asal yang metadata-nya diwarisi.
 * @returns {Function} Kelas baru dengan validasi induk yang diwarisi dan setiap properti opsional.
 */
function PartialType(classRef) {
  class PartialClassType {}
  const storage = getMetadataStorage();
  const targetMetadata = storage.getTargetValidationMetadatas(
    classRef,
    null,
    false,
    false,
  );
  for (const metadata of targetMetadata) {
    storage.addValidationMetadata({ ...metadata, target: PartialClassType });
    const design = Reflect.getMetadata(
      'design:type',
      classRef.prototype,
      metadata.propertyName,
    );
    if (design)
      Reflect.defineMetadata(
        'design:type',
        design,
        PartialClassType.prototype,
        metadata.propertyName,
      );
    IsOptional()(PartialClassType.prototype, metadata.propertyName);
  }
  for (const key of [
    '_exposeMetadatas',
    '_excludeMetadatas',
    '_transformMetadatas',
    '_typeMetadatas',
  ]) {
    // class-transformer menyimpan metadata per kelas (bukan per properti); salin bila ada.
    const map = defaultMetadataStorage[key];
    if (map && map.has(classRef)) {
      for (const entry of map.get(classRef))
        map.set(PartialClassType, [
          ...(map.get(PartialClassType) ?? []),
          entry,
        ]);
    }
  }
  Object.defineProperty(PartialClassType, 'name', {
    value: `Partial${classRef.name}`,
  });
  return PartialClassType;
}
module.exports = { PartialType };
