/**
 * 图标生成脚本
 * 使用 Node.js 和 canvas 生成扩展图标
 * 
 * 安装依赖：npm install canvas
 * 运行：node generate-icons.js
 */

const { createCanvas } = require('canvas');
const fs = require('fs');
const path = require('path');

const sizes = [16, 32, 48, 128];

function drawIcon(ctx, size) {
  const scale = size / 128;
  
  // 清除画布
  ctx.clearRect(0, 0, size, size);
  
  // 背景圆形
  ctx.beginPath();
  ctx.arc(size/2, size/2, size/2 - 2*scale, 0, Math.PI * 2);
  ctx.fillStyle = '#4a90d9';
  ctx.fill();
  
  // 列表图标
  ctx.fillStyle = '#ffffff';
  const lineHeight = 20 * scale;
  const startY = 30 * scale;
  const dotRadius = 5 * scale;
  const lineX = 45 * scale;
  const lineWidth = 55 * scale;
  
  for (let i = 0; i < 3; i++) {
    const y = startY + i * lineHeight + 10 * scale;
    
    // 圆点
    ctx.beginPath();
    ctx.arc(30 * scale, y, dotRadius, 0, Math.PI * 2);
    ctx.fill();
    
    // 线条
    ctx.fillRect(lineX, y - 3*scale, lineWidth, 6*scale);
  }
  
  // 勾选标记
  ctx.strokeStyle = '#22c55e';
  ctx.lineWidth = 4 * scale;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(85 * scale, 85 * scale);
  ctx.lineTo(95 * scale, 95 * scale);
  ctx.lineTo(115 * scale, 70 * scale);
  ctx.stroke();
}

// 生成图标
const iconsDir = path.join(__dirname, 'icons');

sizes.forEach(size => {
  const canvas = createCanvas(size, size);
  const ctx = canvas.getContext('2d');
  
  drawIcon(ctx, size);
  
  const buffer = canvas.toBuffer('image/png');
  const filename = path.join(iconsDir, `icon${size}.png`);
  
  fs.writeFileSync(filename, buffer);
  console.log(`Generated: ${filename}`);
});

console.log('All icons generated successfully!');
