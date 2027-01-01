import html2canvas from 'html2canvas';
import { jsPDF } from 'jspdf';

export async function downloadElementPdf(
  element: HTMLElement | null,
  filename: string,
  orientation: 'portrait' | 'landscape' = 'portrait',
) {
  if (!element) throw new Error('Obsah dokumentu se nepodařilo připravit.');
  const canvas = await html2canvas(element, {
    scale: 2,
    backgroundColor: '#ffffff',
    useCORS: true,
    logging: false,
    width: element.scrollWidth,
    height: element.scrollHeight,
    windowWidth: Math.max(element.scrollWidth, 1200),
  });
  const pdf = new jsPDF({ orientation, unit: 'mm', format: 'a4', compress: true });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const margin = 10;
  const contentWidth = pageWidth - margin * 2;
  const contentHeight = pageHeight - margin * 2;
  const renderedHeight = canvas.height * contentWidth / canvas.width;
  const pages = Math.max(1, Math.ceil(renderedHeight / contentHeight));
  for (let page = 0; page < pages; page++) {
    if (page > 0) pdf.addPage('a4', orientation);
    const y = margin - page * contentHeight;
    pdf.addImage(canvas.toDataURL('image/jpeg', 0.94), 'JPEG', margin, y, contentWidth, renderedHeight, undefined, 'FAST');
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8);
    pdf.setTextColor(110);
    pdf.text(`Luvia Decor · Strana ${page + 1} / ${pages}`, pageWidth - margin, pageHeight - 4, { align: 'right' });
  }
  pdf.save(filename);
}
