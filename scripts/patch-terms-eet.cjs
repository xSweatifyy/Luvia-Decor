const fs = require('fs');
const path = require('path');

// Legacy compatibility patch: only ensure the complaint-protocol footer link exists.
// Legal terms are maintained directly in TermsPage.tsx; never inject legacy EET text
// or modify legal clauses during a production build.
const footerFile = path.join(process.cwd(), 'src', 'components', 'Footer.tsx');
if (fs.existsSync(footerFile)) {
  let footer = fs.readFileSync(footerFile, 'utf8');
  if (!footer.includes("handleNav('complaint')")) {
    const needle = "<li><button onClick={() => handleNav('terms')";
    if (footer.includes(needle)) {
      footer = footer.replace(needle, "<li><button onClick={() => handleNav('complaint')} className=\"hover:text-[#FAF6F0] hover:translate-x-1 transition duration-150 cursor-pointer\">Reklamační protokol</button></li>" + needle);
      fs.writeFileSync(footerFile, footer, 'utf8');
      console.log('[patch-terms-eet] complaint link added to footer');
    }
  }
}
