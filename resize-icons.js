/**
 * 图标缩放脚本
 * 使用 sharp 库将原始图标缩放为不同尺寸
 * 
 * 安装: npm install sharp
 * 运行: node resize-icons.js
 */

const sharp = require('sharp');
const path = require('path');

const sizes = [16, 32, 48, 128];
const inputFile = path.join(__dirname, 'icons', 'original.png');
const outputDir = path.join(__dirname, 'icons');

async function resizeIcons() {
  for (const size of sizes) {
    const outputFile = path.join(outputDir, `icon${size}.png`);
    
    try {
      await sharp(inputFile)
        .resize(size, size, {
          fit: 'contain',
          background: { r: 255, g: 255, b: 255, alpha: 0 }
        })
        .png()
        .toFile(outputFile);
      
      console.log(`Created: icon${size}.png`);
    } catch (error) {
      console.error(`Failed to create icon${size}.png:`, error.message);
    }
  }
  
  console.log('Done!');
}

resizeIcons();
