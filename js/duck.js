// Контурът на патето, което децата оцветяват.
// Всички координати са в система 512x512 (кръгът е вписан в квадрата).

const OFFSET_X = -12;
const OFFSET_Y = 8;

function bodyPath() {
  const p = new Path2D();
  p.moveTo(110, 300);
  p.quadraticCurveTo(62, 250, 70, 205);       // към опашката
  p.quadraticCurveTo(120, 245, 190, 262);     // опашка -> гръб
  p.bezierCurveTo(250, 278, 320, 262, 360, 262); // гръб
  p.bezierCurveTo(440, 270, 455, 380, 360, 418); // гърди
  p.bezierCurveTo(290, 445, 160, 440, 120, 380); // корем
  p.quadraticCurveTo(100, 340, 110, 300);
  p.closePath();
  return p;
}

const HEAD = { x: 335, y: 200, r: 78 };

function headPath() {
  const p = new Path2D();
  p.arc(HEAD.x, HEAD.y, HEAD.r, 0, Math.PI * 2);
  return p;
}

function beakPath() {
  const p = new Path2D();
  p.moveTo(398, 170);
  p.quadraticCurveTo(452, 162, 486, 196);
  p.quadraticCurveTo(488, 210, 468, 218);
  p.quadraticCurveTo(438, 234, 398, 234);
  p.closePath();
  return p;
}

function wingPath() {
  const p = new Path2D();
  p.moveTo(170, 325);
  p.bezierCurveTo(215, 285, 295, 292, 322, 330);
  p.bezierCurveTo(300, 375, 235, 388, 196, 368);
  p.quadraticCurveTo(160, 350, 170, 325);
  p.closePath();
  return p;
}

export function drawDuckOutline(ctx, S) {
  const k = S / 512;
  ctx.save();
  ctx.scale(k, k);
  ctx.translate(OFFSET_X, OFFSET_Y);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const W = 9;

  // Силует: удебелен контур на всички форми и после изрязване на вътрешността,
  // така остава само външната линия на обединението им.
  const shapes = [bodyPath(), headPath(), beakPath()];
  ctx.strokeStyle = '#000';
  ctx.lineWidth = W * 2;
  for (const p of shapes) ctx.stroke(p);
  ctx.globalCompositeOperation = 'destination-out';
  for (const p of shapes) ctx.fill(p);
  ctx.globalCompositeOperation = 'source-over';

  // Вътрешни линии
  ctx.lineWidth = W * 0.8;
  ctx.stroke(wingPath());
  // граница между човката и главата
  ctx.beginPath();
  ctx.arc(HEAD.x, HEAD.y, HEAD.r, -0.37, 0.46);
  ctx.stroke();
  // уста
  ctx.beginPath();
  ctx.moveTo(406, 203);
  ctx.quadraticCurveTo(445, 208, 484, 205);
  ctx.stroke();
  // око
  ctx.fillStyle = '#000';
  ctx.beginPath();
  ctx.arc(362, 182, 14, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.arc(367, 177, 4.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// Точки (в 512 система, след отместването), подходящи за заливане на всяка част.
export const DUCK_REGIONS = {
  background: [256, 492],
  body: [150 + OFFSET_X, 345 + OFFSET_Y],
  wing: [248 + OFFSET_X, 335 + OFFSET_Y],
  head: [315 + OFFSET_X, 225 + OFFSET_Y],
  beakTop: [440 + OFFSET_X, 190 + OFFSET_Y],
  beakBottom: [440 + OFFSET_X, 222 + OFFSET_Y],
};
