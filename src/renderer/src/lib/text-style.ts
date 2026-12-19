function hexToRgb(color: string): [number, number, number] | null {
  const match = /^#([0-9a-f]{6})$/i.exec(color.trim())
  if (!match) return null
  const value = Number.parseInt(match[1], 16)
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255]
}

function rgbToHex(rgb: [number, number, number]): string {
  return `#${rgb.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`
}

function rgbToHsl(rgb: [number, number, number]): [number, number, number] {
  const red = rgb[0] / 255
  const green = rgb[1] / 255
  const blue = rgb[2] / 255
  const max = Math.max(red, green, blue)
  const min = Math.min(red, green, blue)
  const lightness = (max + min) / 2
  if (max === min) return [0, 0, lightness]
  const delta = max - min
  const saturation = lightness > 0.5 ? delta / (2 - max - min) : delta / (max + min)
  let hue = 0
  if (max === red) hue = (green - blue) / delta + (green < blue ? 6 : 0)
  else if (max === green) hue = (blue - red) / delta + 2
  else hue = (red - green) / delta + 4
  return [hue / 6, saturation, lightness]
}

function hueChannel(start: number, end: number, hue: number): number {
  let next = hue
  if (next < 0) next += 1
  if (next > 1) next -= 1
  if (next < 1 / 6) return start + (end - start) * 6 * next
  if (next < 1 / 2) return end
  if (next < 2 / 3) return start + (end - start) * (2 / 3 - next) * 6
  return start
}

function hslToRgb(hue: number, saturation: number, lightness: number): [number, number, number] {
  if (saturation === 0) {
    const channel = Math.round(lightness * 255)
    return [channel, channel, channel]
  }
  const end = lightness < 0.5 ? lightness * (1 + saturation) : lightness + saturation - lightness * saturation
  const start = 2 * lightness - end
  return [
    Math.round(hueChannel(start, end, hue + 1 / 3) * 255),
    Math.round(hueChannel(start, end, hue) * 255),
    Math.round(hueChannel(start, end, hue - 1 / 3) * 255),
  ]
}

export function themeTextColor(dark: boolean): string {
  return dark ? '#f5f5f7' : '#1d1d1f'
}

export function adaptTextColor(color: string, dark: boolean): string {
  const rgb = hexToRgb(color)
  if (!rgb) return themeTextColor(dark)
  const [hue, saturation, lightness] = rgbToHsl(rgb)
  if (dark && lightness >= 0.62) return rgbToHex(rgb)
  if (!dark && lightness <= 0.42) return rgbToHex(rgb)
  return rgbToHex(hslToRgb(hue, saturation, dark ? 0.78 : 0.28))
}

export function applyTextStyle(color: string | null, opacity: number, dark = document.documentElement.classList.contains('dark')): void {
  const root = document.documentElement
  const names = ['--foreground', '--muted-foreground', '--fc-classic-foreground', '--fc-classic-muted-foreground', '--fc-classic-button-foreground']
  const alpha = Math.min(100, Math.max(20, opacity)) / 100
  if (!color && alpha >= 1) {
    for (const name of names) root.style.removeProperty(name)
    return
  }
  const chosen = color ? adaptTextColor(color, dark) : themeTextColor(dark)
  const rgb = hexToRgb(chosen)
  if (!rgb) {
    for (const name of names) root.style.removeProperty(name)
    return
  }
  const paint = alpha >= 1 ? `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})` : `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`
  for (const name of names) root.style.setProperty(name, paint)
}
