// One-off branded post image from the shell (daily posts use scripts/social/):
//   node scripts/socialImage.js public/social/x.jpg "Kicker" "Title" "Line 1" "Line 2"
const path = require("path");
const { renderImage } = require("./social/render");

const [out, kicker, title, ...lines] = process.argv.slice(2);
if (!out || !title) {
    console.error('Usage: node scripts/socialImage.js public/social/x.jpg "Kicker" "Title" ["Line" ...]');
    process.exit(1);
}
renderImage({ kicker, title, lines }, path.resolve(out)).then(p => console.log("Wrote", p));
