/**
 * A report in slide format as a PDF: one 16:9 page per slide, each drawn
 * exactly as it looks on screen. Libraries load on first use.
 */
export async function downloadSlidesPdf(slides: HTMLElement[], fileName: string) {
  if (!slides.length) throw new Error('There are no slides to export.')
  const [{ toJpeg }, { jsPDF }] = await Promise.all([import('html-to-image'), import('jspdf')])
  await document.fonts.ready
  // 13.33 x 7.5 in, PowerPoint's widescreen size.
  const W = 338.67
  const H = 190.5
  const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: [W, H] })
  for (let i = 0; i < slides.length; i++) {
    const el = slides[i]
    const img = await toJpeg(el, { quality: 0.92, pixelRatio: 2, backgroundColor: '#ffffff' })
    if (i > 0) pdf.addPage([W, H], 'landscape')
    pdf.addImage(img, 'JPEG', 0, 0, W, H)
  }
  pdf.save(fileName)
}
