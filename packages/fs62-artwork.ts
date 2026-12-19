export type StyleValue = { name: string; desc: string; paper: string; ink: string; accent: string; marks: string }

// 降级默认值：API 加载失败时保留原4款
export const DEFAULT_STYLES: Record<string, StyleValue> = {
  coast:    { name: '极简杂志', desc: '留白 · 细线',    paper: '#F3F0E7', ink: '#102D37', accent: '#72C6AF', marks: '#62938F' },
  launch:   { name: '大字撞色', desc: '粗体 · 几何色块', paper: '#F1F3FD', ink: '#172785', accent: '#FF684E', marks: '#718CFF' },
  collage:  { name: '复古拼贴', desc: '纸张 · 网点',    paper: '#EDE0C7', ink: '#3D262C', accent: '#C44E39', marks: '#806047' },
  gradient: { name: '霓虹渐变', desc: '光晕 · 层次',    paper: '#F0F1FF', ink: '#111732', accent: '#8470FD', marks: '#5F6FDF' },
}

export interface ArtworkConfig {
  style: string
  accent: string
  brand: string
  title: string
  subtitle: string
  logo: string
  product: string
}

export function paintArtwork(
  ctx: CanvasRenderingContext2D, W: number, H: number, dpr: number,
  artConfig: ArtworkConfig, override: { style?: string; title?: string; image?: string },
  style: Omit<StyleValue, 'desc'>, aiImage: string | undefined,
  getImage: (src: string) => HTMLImageElement | undefined,
) {
  const accent = artConfig.accent || style.accent
  const brand = artConfig.brand || 'BRAND'
  const title = override.title || artConfig.title || '耳机新品发布，喜欢深蓝色'
  ctx.fillStyle = style.paper; ctx.fillRect(0, 0, W, H)
  if (override.image) {
    drawArtworkImage(ctx, override.image, 0, 0, W, H, true)
    return
  }
  if (aiImage) {
    drawArtworkImage(ctx, aiImage, 0, 0, W, H, true)
    if (artConfig.logo) drawArtworkImage(ctx, artConfig.logo, W * 0.78, H * 0.08, W * 0.14, H * 0.22)
    if (artConfig.product) drawArtworkImage(ctx, artConfig.product, W * 0.7, H * 0.42, W * 0.22, H * 0.42)
    return
  }
  const faceStyle = override.style ?? artConfig.style
  if (faceStyle === 'coast') {
    ctx.strokeStyle = style.marks; ctx.globalAlpha = 0.1; ctx.lineWidth = 0.5 * dpr
    for (let y = 0; y < H; y += 20 * dpr) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke() }
    ctx.globalAlpha = 1
    ctx.fillStyle = accent; ctx.fillRect(0, H - 7 * dpr, W, 7 * dpr)
    ctx.fillStyle = style.ink; ctx.font = `bold ${Math.round(H * 0.095)}px Arial,sans-serif`
    ctx.textAlign = 'left'; ctx.textBaseline = 'top'
    ctx.fillText('EXHIBITION', W * 0.08, H * 0.07)
    ctx.fillStyle = accent; ctx.fillRect(W * 0.08, H * 0.21, W * 0.07, 2 * dpr)
    ctx.fillStyle = style.ink; ctx.font = `bold ${Math.round(H * 0.065)}px Arial,sans-serif`
    ctx.fillText(brand, W * 0.08, H * 0.25)
    ctx.fillStyle = style.marks; ctx.font = `${Math.round(H * 0.042)}px Arial,sans-serif`
    ctx.fillText('EDITORIAL', W * 0.08, H * 0.41)
    ctx.fillStyle = style.marks; ctx.font = `${Math.round(H * 0.034)}px Arial,sans-serif`
    ctx.fillText(title, W * 0.08, H * 0.5)
    if (artConfig.subtitle) {
      ctx.font = `${Math.round(H * 0.03)}px Arial,sans-serif`
      ctx.fillText(artConfig.subtitle, W * 0.08, H * 0.57)
    }
  } else if (faceStyle === 'launch') {
    ctx.fillStyle = accent; ctx.globalAlpha = 0.9; ctx.fillRect(W * 0.5, 0, W * 0.5, H * 0.72); ctx.globalAlpha = 1
    ctx.fillStyle = style.ink; ctx.font = `900 ${Math.round(H * 0.13)}px Arial,sans-serif`
    ctx.textAlign = 'left'; ctx.textBaseline = 'top'
    ctx.fillText(brand, W * 0.06, H * 0.09); ctx.fillText('STUDIO', W * 0.06, H * 0.24)
    ctx.fillStyle = style.marks; ctx.font = `${Math.round(H * 0.038)}px Arial,sans-serif`
    ctx.fillText(title, W * 0.06, H * 0.44)
  } else if (artConfig.style === 'collage') {
    ctx.fillStyle = style.marks; ctx.globalAlpha = 0.06
    for (let i = 0; i < W / (5 * dpr); i++) for (let j = 0; j < H / (5 * dpr); j++) {
      ctx.beginPath(); ctx.arc(i * 5 * dpr, j * 5 * dpr, 1 * dpr, 0, Math.PI * 2); ctx.fill()
    }
    ctx.globalAlpha = 1
    ctx.fillStyle = accent; ctx.fillRect(0, 0, W * 0.025, H); ctx.fillRect(0, H - 6 * dpr, W, 6 * dpr)
    ctx.fillStyle = style.ink; ctx.font = `bold ${Math.round(H * 0.085)}px Georgia,serif`
    ctx.textAlign = 'left'; ctx.textBaseline = 'top'
    ctx.fillText(brand || 'ARCHIVE', W * 0.08, H * 0.1)
    ctx.fillStyle = style.marks; ctx.font = `${Math.round(H * 0.038)}px Georgia,serif`
    ctx.fillText(override.title || artConfig.subtitle || 'THE SUMMER COLLECTION', W * 0.08, H * 0.25)
  } else {
    const grad = ctx.createRadialGradient(W * 0.72, H * 0.28, 0, W * 0.72, H * 0.28, W * 0.6)
    grad.addColorStop(0, accent + '88'); grad.addColorStop(1, style.paper)
    ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H)
    ctx.fillStyle = style.ink; ctx.font = `bold ${Math.round(H * 0.085)}px Arial,sans-serif`
    ctx.textAlign = 'left'; ctx.textBaseline = 'top'; ctx.fillText(brand || 'BEYOND', W * 0.08, H * 0.1)
    ctx.fillStyle = accent; ctx.font = `${Math.round(H * 0.048)}px Arial,sans-serif`
    ctx.fillText(title, W * 0.08, H * 0.23)
    ctx.strokeStyle = accent; ctx.lineWidth = 1 * dpr; ctx.globalAlpha = 0.35
    for (let r = 1; r <= 5; r++) { ctx.beginPath(); ctx.arc(W * 0.72, H * 0.5, r * W * 0.075, 0, Math.PI * 2); ctx.stroke() }
    ctx.globalAlpha = 1
  }
  if (artConfig.logo) drawArtworkImage(ctx, artConfig.logo, W * 0.78, H * 0.08, W * 0.14, H * 0.22)
  if (artConfig.product) drawArtworkImage(ctx, artConfig.product, W * 0.7, H * 0.42, W * 0.22, H * 0.42)

  function drawArtworkImage(ctx: CanvasRenderingContext2D, src: string, x: number, y: number, width: number, height: number, cover = false) {
    const image = getImage(src)
    if (!image?.complete || !image.naturalWidth) return
    const scale = cover ? Math.max(width / image.naturalWidth, height / image.naturalHeight) : Math.min(width / image.naturalWidth, height / image.naturalHeight)
    const drawWidth = image.naturalWidth * scale
    const drawHeight = image.naturalHeight * scale
    ctx.drawImage(image, x + (width - drawWidth) / 2, y + (height - drawHeight) / 2, drawWidth, drawHeight)
  }
}
