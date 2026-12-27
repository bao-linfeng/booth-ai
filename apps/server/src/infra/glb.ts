export function checkModel(body: Buffer) {
  if (
    body.toString('ascii', 0, 4) !== 'glTF' ||
    body.readUInt32LE(4) !== 2 ||
    body.readUInt32LE(8) !== body.length ||
    body.toString('ascii', 16, 20) !== 'JSON'
  )
    throw new Error();
  const end = 20 + body.readUInt32LE(12);
  if (end > body.length || end % 4 !== 0) throw new Error();
  const model = JSON.parse(body.toString('utf8', 20, end));
  if (
    model.asset?.version !== '2.0' ||
    !model.meshes?.length ||
    !model.nodes?.length ||
    end + 8 > body.length ||
    body.readUInt32LE(end) + end + 8 !== body.length ||
    body.readUInt32LE(end + 4) !== 0x004e4942
  )
    throw new Error();
  // A public download must be self-contained and cannot resolve private or external textures.
  for (const resource of [...(model.buffers ?? []), ...(model.images ?? [])]) {
    if (resource.uri !== undefined) throw new Error();
  }
}
