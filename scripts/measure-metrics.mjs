import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer';
import lighthouse from 'lighthouse';
import * as chromeLauncher from 'chrome-launcher';

const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const baseUrl = 'http://127.0.0.1:8000';
const variants = [
  { id: 'flat', name: 'Corriente 1', page: '/pages/estilo-1-flat.html' },
  { id: 'neu', name: 'Corriente 2', page: '/pages/estilo-2-neumorfismo.html' },
  { id: 'glass', name: 'Corriente 3', page: '/pages/estilo-3-glasmorfismo.html' },
];

function parseRgb(color) {
  if (!color || color === 'transparent' || color === 'rgba(0, 0, 0, 0)') return null;
  const rgb = color.match(/rgba?\(([^)]+)\)/i);
  if (!rgb) return null;
  const parts = rgb[1].split(',').map((v) => Number.parseFloat(v.trim()));
  if (parts.length < 3) return null;
  return { r: parts[0], g: parts[1], b: parts[2], a: parts[3] ?? 1 };
}

function luminance({ r, g, b }) {
  const normalize = (n) => {
    const c = n / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * normalize(r) + 0.7152 * normalize(g) + 0.0722 * normalize(b);
}

function contrastRatio(fg, bg) {
  if (!fg || !bg) return null;
  const fgLum = luminance(fg);
  const bgLum = luminance(bg);
  const lighter = Math.max(fgLum, bgLum);
  const darker = Math.min(fgLum, bgLum);
  return (lighter + 0.05) / (darker + 0.05);
}

function blendColors(fg, bg) {
  if (!fg) return bg;
  if (!bg) return fg;
  const alpha = fg.a ?? 1;
  return {
    r: Math.round((fg.r * alpha) + (bg.r * (1 - alpha))),
    g: Math.round((fg.g * alpha) + (bg.g * (1 - alpha))),
    b: Math.round((fg.b * alpha) + (bg.b * (1 - alpha))),
  };
}

function getEffectiveBackgroundColor(element, doc) {
  let current = element;
  while (current && current !== doc.body) {
    const style = doc.defaultView.getComputedStyle(current);
    const bg = parseRgb(style.backgroundColor);
    if (bg && (bg.a ?? 1) > 0.1) {
      const next = current.parentElement;
      if (!next) return bg;
      const parentBg = parseRgb(doc.defaultView.getComputedStyle(next).backgroundColor);
      return blendColors(bg, parentBg || { r: 255, g: 255, b: 255, a: 1 });
    }
    current = current.parentElement;
  }
  const bodyBg = parseRgb(doc.defaultView.getComputedStyle(doc.body).backgroundColor);
  return bodyBg || { r: 255, g: 255, b: 255 };
}

function extractCssMetrics(filePath) {
  const css = fs.readFileSync(filePath, 'utf8');
  const lines = css.split(/\r?\n/).length;
  const bytes = Buffer.byteLength(css, 'utf8');
  return { lines, bytesKB: Number((bytes / 1024).toFixed(2)) };
}

function buildDevToolsMetrics(metrics) {
  const metricMap = new Map(metrics.map((metric) => [metric.name, metric.value]));
  const navigationStart = metricMap.get('NavigationStart') ?? 0;

  const toSeconds = (name) => Number(((metricMap.get(name) ?? 0) - navigationStart).toFixed(3));

  return {
    domContentLoaded: toSeconds('DomContentLoaded'),
    firstMeaningfulPaint: toSeconds('FirstMeaningfulPaint'),
    layoutDuration: Number((metricMap.get('LayoutDuration') ?? 0).toFixed(3)),
    recalcStyleDuration: Number((metricMap.get('RecalcStyleDuration') ?? 0).toFixed(3)),
    scriptDuration: Number((metricMap.get('ScriptDuration') ?? 0).toFixed(3)),
    taskDuration: Number((metricMap.get('TaskDuration') ?? 0).toFixed(3)),
    jsHeapUsedKB: Number(((metricMap.get('JSHeapUsedSize') ?? 0) / 1024).toFixed(2)),
    jsHeapTotalKB: Number(((metricMap.get('JSHeapTotalSize') ?? 0) / 1024).toFixed(2)),
    layoutCount: Number(metricMap.get('LayoutCount') ?? 0),
    recalcStyleCount: Number(metricMap.get('RecalcStyleCount') ?? 0),
  };
}

async function measureVariant(variant) {
  const launcher = await chromeLauncher.launch({
    chromePath,
    chromeFlags: ['--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
  });

  chromeLauncher.Launcher.prototype.destroyTmp = function () {};

  try {
    const result = await lighthouse(`${baseUrl}${variant.page}`, {
      port: launcher.port,
      onlyCategories: ['performance', 'accessibility', 'best-practices'],
      logLevel: 'error',
      output: 'json',
    });

    const lhr = result.lhr;
    const audits = lhr.audits;

    const metrics = {
      variant: variant.id,
      name: variant.name,
      fcp: Number((audits['first-contentful-paint'].numericValue / 1000).toFixed(2)),
      lcp: Number((audits['largest-contentful-paint'].numericValue / 1000).toFixed(2)),
      cls: Number(audits['cumulative-layout-shift'].numericValue.toFixed(3)),
      tti: Number((audits['interactive'].numericValue / 1000).toFixed(2)),
      performance: Number((lhr.categories.performance.score * 100).toFixed(1)),
      accessibility: Number((lhr.categories.accessibility.score * 100).toFixed(1)),
      bestPractices: Number((lhr.categories['best-practices'].score * 100).toFixed(1)),
    };

    const browser = await puppeteer.launch({
      executablePath: chromePath,
      headless: 'new',
      args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
    });
    const page = await browser.newPage();
    await page.goto(`${baseUrl}${variant.page}`, { waitUntil: 'networkidle2' });

    const client = await page.target().createCDPSession();
    await client.send('Performance.enable');
    const devtoolsMetrics = buildDevToolsMetrics((await client.send('Performance.getMetrics')).metrics);

    const pageData = await page.evaluate(() => {
      const resources = performance.getEntriesByType('resource');
      const transferSize = resources.reduce((total, entry) => total + (entry.transferSize || 0), 0);
      const selectors = [
        '.page-header__title',
        '.stat-card__value',
        '.task-item__name',
        '.form-group__label',
        '.btn--primary',
        '.nav__brand-name',
        '.nav__link--active',
      ];

      const ratios = [];

      function parseColor(value) {
        const match = value?.match(/rgba?\(([^)]+)\)/i);
        if (!match) return null;
        const [r, g, b, a = 1] = match[1].split(',').map((part) => Number.parseFloat(part.trim()));
        return { r, g, b, a };
      }

      function blendColors(fg, bg) {
        if (!fg) return bg;
        if (!bg) return fg;
        const alpha = Math.min(1, Math.max(0, fg.a ?? 1));
        return {
          r: Math.round((fg.r * alpha) + (bg.r * (1 - alpha))),
          g: Math.round((fg.g * alpha) + (bg.g * (1 - alpha))),
          b: Math.round((fg.b * alpha) + (bg.b * (1 - alpha))),
          a: 1,
        };
      }

      function getEffectiveBackgroundColor(element) {
        const bodyBg = parseColor(getComputedStyle(document.body).backgroundColor) || { r: 255, g: 255, b: 255, a: 1 };
        let current = element;
        let background = { ...bodyBg };

        while (current && current !== document.body) {
          const bg = parseColor(getComputedStyle(current).backgroundColor);
          if (bg && (bg.a ?? 1) > 0.01) {
            background = blendColors(bg, background);
            if ((bg.a ?? 1) >= 0.98) break;
          }
          current = current.parentElement;
        }

        return background;
      }

      function getContrast(el) {
        const style = getComputedStyle(el);
        const fg = parseColor(style.color);
        const bg = getEffectiveBackgroundColor(el);
        if (!fg || !bg) return null;

        const lum = (c) => {
          const norm = c / 255;
          return norm <= 0.03928 ? norm / 12.92 : ((norm + 0.055) / 1.055) ** 2.4;
        };

        const l1 = 0.2126 * lum(fg.r) + 0.7152 * lum(fg.g) + 0.0722 * lum(fg.b);
        const l2 = 0.2126 * lum(bg.r) + 0.7152 * lum(bg.g) + 0.0722 * lum(bg.b);
        const lighter = Math.max(l1, l2);
        const darker = Math.min(l1, l2);
        return (lighter + 0.05) / (darker + 0.05);
      }

      selectors.forEach((selector) => {
        const element = document.querySelector(selector);
        if (element) {
          const ratio = getContrast(element);
          if (ratio) ratios.push(ratio);
        }
      });

      return {
        transferSize,
        minContrast: Math.min(...ratios),
      };
    });

    await browser.close();

    const cssFile = path.join(process.cwd(), 'styles', `${variant.id === 'flat' ? '1-flat.css' : variant.id === 'neu' ? '2-neumorfismo.css' : '3-glasmorfismo.css'}`);
    const cssMetrics = extractCssMetrics(cssFile);

    return {
      ...metrics,
      cssLines: cssMetrics.lines,
      cssKB: cssMetrics.bytesKB,
      totalPageKB: Number((pageData.transferSize / 1024).toFixed(2)),
      minContrast: Number(pageData.minContrast.toFixed(2)),
      devtools: devtoolsMetrics,
    };
  } finally {
    await launcher.kill();
  }
}

const results = [];
for (const variant of variants) {
  const data = await measureVariant(variant);
  results.push(data);
}

fs.writeFileSync(path.join(process.cwd(), 'metrics-real.json'), JSON.stringify(results, null, 2), 'utf8');
console.log(JSON.stringify(results, null, 2));
