/**
 * A report as a PDF: one PDF page per report page, each drawn exactly as it
 * looks on screen. Slides are 16:9 (PowerPoint's widescreen size, 13.33 x
 * 7.5 in); documents are A4 portrait. Libraries load on first use.
 */
export async function downloadSlidesPdf(pages: HTMLElement[], fileName: string, size: 'slides' | 'a4' = 'slides') {
  if (!pages.length) throw new Error('There are no pages to export.')
  const [{ toJpeg }, { jsPDF }] = await Promise.all([import('html-to-image'), import('jspdf')])
  await document.fonts.ready
  const [W, H] = size === 'slides' ? [338.67, 190.5] : [210, 297]
  const orientation = size === 'slides' ? 'landscape' : 'portrait'
  const pdf = new jsPDF({ orientation, unit: 'mm', format: [W, H] })
  for (let i = 0; i < pages.length; i++) {
    const img = await toJpeg(pages[i], { quality: 0.92, pixelRatio: 2, backgroundColor: '#ffffff' })
    if (i > 0) pdf.addPage([W, H], orientation)
    pdf.addImage(img, 'JPEG', 0, 0, W, H)
  }
  pdf.save(fileName)
}
