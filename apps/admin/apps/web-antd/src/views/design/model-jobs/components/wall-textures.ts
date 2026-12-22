import type { GLTFParser } from 'three/addons/loaders/GLTFLoader.js';

// 只读取当前 GLB 的墙面材质，避免混入展具纹理和设计后续版本。
export async function wallTextures(
  parser: Pick<GLTFParser, 'getDependency' | 'json'>,
) {
  const { nodes, meshes, materials, textures, images } = parser.json;
  const faces = new Map<number, string>();
  for (const node of nodes ?? []) {
    const label = String(node.extras?.fs62_face ?? '').match(
      /^wall:(.+):(front|back)$/,
    );
    for (const primitive of meshes?.[node.mesh]?.primitives ?? []) {
      const material = materials?.[primitive.material];
      const fallback = String(material?.name ?? '').match(
        /^展台画面 · w(\d+)-(front|back)/,
      );
      if (!label && !fallback) continue;
      const index = material?.pbrMetallicRoughness?.baseColorTexture?.index;
      const source = textures?.[index]?.source;
      const bufferView = images?.[source]?.bufferView;
      if (bufferView === null || bufferView === undefined) continue;
      const wall = label?.[1] ?? `墙体 ${fallback?.[1]}`;
      const side = (label ?? fallback)?.[2] === 'front' ? '正面' : '背面';
      faces.set(source, `${wall} · ${side}`);
    }
  }
  const result: { name: string; blob: Blob }[] = [];
  for (const [source, name] of faces) {
    const image = images[source];
    try {
      const data = await parser.getDependency('bufferView', image.bufferView);
      result.push({ name, blob: new Blob([data], { type: image.mimeType }) });
    } catch {
      // 单张贴图不可用时保留模型和其他画面。
    }
  }
  return result;
}
