// Draws a bearer's entry pass as a 1080×1350 PNG (good for WhatsApp and printing).
function loadImg(src) {
  return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
}
async function drawPass(card) {
  const b = card.bearer, W = 1080, H = 1350;
  const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
  const x = cv.getContext("2d");
  const [badge, photo] = await Promise.all([loadImg("/img/badge.png"), loadImg(b.photo)]);
  x.fillStyle = "#ccffcc"; x.fillRect(0, 0, W, H);
  // red / white / blue corner like the card
  x.save(); x.translate(W - 40, -40); x.rotate(Math.PI / 4);
  x.fillStyle = "#29abe2"; x.fillRect(-150, 70, 300, 300); x.fillStyle = "#fff"; x.fillRect(-150, 45, 300, 300); x.fillStyle = "#ff0000"; x.fillRect(-150, 20, 300, 300);
  x.restore();
  x.fillStyle = "#006b36"; x.fillRect(0, 0, W, 230);
  x.drawImage(badge, 40, 25, 180, 180);
  x.fillStyle = "#fff"; x.font = "900 54px Impact, 'Arial Black', sans-serif"; x.fillText("ENTRY PASS", 250, 100);
  x.font = "600 34px Arial, sans-serif"; x.fillText("Tinubu Again Movement Humanitarian", 250, 152);
  x.font = "800 40px Arial, sans-serif"; x.fillText("Card No. " + card.code, 250, 200);
  // stripe
  [["#fff", 0, 360], ["#ff0000", 360, 760], ["#fff", 760, 800], ["#29abe2", 800, W]].forEach(([c, a, z]) => { x.fillStyle = c; x.fillRect(a, 230, z - a, 14); });
  // photo with gold frame, cover-cropped
  const px = 60, py = 300, pw = 420, ph = 520;
  x.fillStyle = "#d4a017"; x.fillRect(px - 10, py - 10, pw + 20, ph + 20);
  const s = Math.max(pw / photo.width, ph / photo.height), sw = pw / s, sh = ph / s;
  x.drawImage(photo, (photo.width - sw) / 2, (photo.height - sh) / 2, sw, sh, px, py, pw, ph);
  // details
  const field = (label, value, y) => {
    x.fillStyle = "#004d27"; x.font = "800 28px Arial, sans-serif"; x.fillText(label.toUpperCase(), 530, y);
    x.fillStyle = "#14241a"; x.font = "700 40px Arial, sans-serif";
    const words = String(value).split(" "); let line = "", yy = y + 48;
    for (const w of words) { if (x.measureText(line + w).width > 500 && line) { x.fillText(line.trim(), 530, yy); line = ""; yy += 46; } line += w + " "; }
    x.fillText(line.trim(), 530, yy); return yy + 70;
  };
  let y = 330;
  y = field("Name", b.name, y); y = field("Phone", fmtPhone(b.phone), y); y = field("LGA", b.lga, y);
  // verified band
  x.fillStyle = "#006b36"; x.fillRect(0, 900, W, 130);
  x.fillStyle = "#fff"; x.font = "900 74px Impact, 'Arial Black', sans-serif"; x.textAlign = "center"; x.fillText("✔ VERIFIED", W / 2, 990);
  x.fillStyle = "#004d27"; x.font = "600 34px Arial, sans-serif";
  x.fillText("Verified " + fmtTime(b.verifiedAt) + " by " + b.verifiedBy, W / 2, 1100);
  x.fillStyle = "#006b36"; x.font = "900 52px Impact, 'Arial Black', sans-serif"; x.fillText("#TinubuAgain 2027", W / 2, 1210);
  x.fillStyle = "#14241a"; x.font = "italic 600 32px Arial, sans-serif"; x.fillText("Let the great work continue", W / 2, 1265);
  x.textAlign = "left";
  return cv;
}
