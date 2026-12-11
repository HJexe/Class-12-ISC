import express from 'express';
import path from 'path';
import fs from 'fs';
import zlib from 'zlib';
import { fileURLToPath } from 'url';
import { buildNotesData, discoverRawFiles, SUBJECT_STREAMS } from './scripts/sync-notes.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = 3000;
const CANONICAL_ORIGIN = 'https://class12isc.dpdns.org';

app.disable('x-powered-by');
app.use(express.json({ limit: '10mb' }));

// Lightweight built-in Gzip compression middleware for text/JSON/HTML/CSS/JS/SVG
app.use((req, res, next) => {
  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  if (!/\bgzip\b/i.test(acceptEncoding) || req.method === 'HEAD') {
    return next();
  }

  const origWrite = res.write.bind(res);
  const origEnd = res.end.bind(res);
  const chunks: Buffer[] = [];
  let shouldCompress: boolean | null = null;

  const checkCompressible = () => {
    if (shouldCompress !== null) return shouldCompress;
    const ct = String(res.getHeader('Content-Type') || '').toLowerCase();
    const ce = res.getHeader('Content-Encoding');
    shouldCompress = !ce && /^(text\/|application\/(json|javascript|xml|xhtml\+xml)|image\/svg\+xml)/i.test(ct);
    return shouldCompress;
  };

  (res as any).write = function (chunk: any, encoding?: any, cb?: any) {
    if (checkCompressible()) {
      if (chunk) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, typeof encoding === 'string' ? encoding as BufferEncoding : 'utf8'));
      }
      if (typeof encoding === 'function') encoding();
      else if (typeof cb === 'function') cb();
      return true;
    }
    return origWrite(chunk, encoding, cb);
  };

  (res as any).end = function (chunk?: any, encoding?: any, cb?: any) {
    if (typeof chunk === 'function') {
      cb = chunk;
      chunk = undefined;
    } else if (typeof encoding === 'function') {
      cb = encoding;
      encoding = undefined;
    }

    if (checkCompressible()) {
      if (chunk) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, typeof encoding === 'string' ? encoding as BufferEncoding : 'utf8'));
      }
      const raw = Buffer.concat(chunks);
      if (raw.length < 1024) {
        return origEnd(raw, cb);
      }
      zlib.gzip(raw, (err, compressed) => {
        if (err) {
          return origEnd(raw, cb);
        }
        res.removeHeader('Content-Length');
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Vary', 'Accept-Encoding');
        origEnd(compressed, cb);
      });
      return res;
    }
    return origEnd(chunk, encoding, cb);
  };

  next();
});

// Security & crawler-friendly headers
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// Load & sync notes data into memory
let notesData: any[] = [];
try {
  notesData = buildNotesData();
} catch (e) {
  console.error('buildNotesData failed on startup, loading existing notes-data.json:', e);
  try {
    const jsonPath = path.join(__dirname, 'notes-data.json');
    if (fs.existsSync(jsonPath)) {
      const raw = fs.readFileSync(jsonPath, 'utf8');
      notesData = JSON.parse(raw);
    }
  } catch (err) {
    console.error('Error loading notes-data.json:', err);
  }
}

if (!notesData || notesData.length === 0) {
  try {
    const jsPath = path.join(__dirname, 'notes-data.js');
    if (fs.existsSync(jsPath)) {
      const jsRaw = fs.readFileSync(jsPath, 'utf8');
      const cleanJson = jsRaw.replace(/^window\.__FALLBACK_NOTES_DATA__\s*=\s*/, '').replace(/;\s*$/, '');
      notesData = JSON.parse(cleanJson);
    }
  } catch (err) {
    console.error('Error loading fallback notes-data.js:', err);
  }
}

const STREAM_LABELS: Record<string, string> = {
  commerce: 'Commerce',
  science: 'Science',
  humanities: 'Humanities'
};

const SUBJECT_NAMES = Object.keys(SUBJECT_STREAMS);

function toSlug(val: string) {
  return String(val || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function escapeMeta(str: string) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function renderHtmlForRoute(reqPath: string): string {
  const indexPath = path.join(__dirname, 'index.html');
  let html = fs.readFileSync(indexPath, 'utf8');

  const cleanPath = reqPath.replace(/\/+$/, '') || '/';
  const parts = cleanPath.split('/').filter(Boolean);

  let pageTitle = 'Class 12 ISC Notes & Prelim Papers — ISC.exe 2.0';
  let pageDesc = 'Free Class 12 ISC notes, school prelim papers, formula sheets & specimen solutions across Commerce, Science & Humanities. Instant Drive access, zero login.';
  let canonicalUrl = `${CANONICAL_ORIGIN}/`;
  let breadcrumbItems = [
    { '@type': 'ListItem', position: 1, name: 'Home', item: `${CANONICAL_ORIGIN}/` }
  ];

  if (parts[0] === 'notes' || parts[0] === 'workspace') {
    if (parts.length === 1) {
      pageTitle = 'Class 12 ISC Notes Directory — All Subjects & Prelims | ISC.exe 2.0';
      pageDesc = 'Browse 890+ curated Class 12 ISC chapter notes, formula sheets, and past school prelim papers organized by Commerce, Science, and Humanities.';
      canonicalUrl = `${CANONICAL_ORIGIN}/${parts[0]}`;
      breadcrumbItems.push({ '@type': 'ListItem', position: 2, name: 'Notes Directory', item: canonicalUrl });
    } else {
      const streamKey = parts[1].toLowerCase();
      const streamName = STREAM_LABELS[streamKey];
      const matchedSubject = SUBJECT_NAMES.find(s => toSlug(s) === toSlug(parts[2] || parts[1]));

      if (streamName && matchedSubject) {
        const subjectCount = notesData.filter(n => n.subject && n.subject.toLowerCase() === matchedSubject.toLowerCase()).length;
        pageTitle = `Class 12 ISC ${matchedSubject} Notes & Prelim Papers | ISC.exe 2.0`;
        pageDesc = `Free Class 12 ISC ${matchedSubject} (${streamName}) study material: ${subjectCount || 'curated'} chapter notes, revision sheets, specimen papers & past school prelims.`;
        canonicalUrl = `${CANONICAL_ORIGIN}/notes/${streamKey}/${toSlug(matchedSubject)}`;
        breadcrumbItems.push(
          { '@type': 'ListItem', position: 2, name: `${streamName} Notes`, item: `${CANONICAL_ORIGIN}/notes/${streamKey}` },
          { '@type': 'ListItem', position: 3, name: matchedSubject, item: canonicalUrl }
        );
      } else if (streamName) {
        pageTitle = `Class 12 ISC ${streamName} Notes & Papers | ISC.exe 2.0`;
        pageDesc = `Free Class 12 ISC ${streamName} notes, school prelim papers, specimen solutions, and quick revision sheets with instant Google Drive preview.`;
        canonicalUrl = `${CANONICAL_ORIGIN}/notes/${streamKey}`;
        breadcrumbItems.push({ '@type': 'ListItem', position: 2, name: `${streamName} Notes`, item: canonicalUrl });
      } else if (matchedSubject) {
        pageTitle = `Class 12 ISC ${matchedSubject} Notes & Prelim Papers | ISC.exe 2.0`;
        pageDesc = `Free Class 12 ISC ${matchedSubject} notes, chapter summaries, specimen questions & prelim papers on ISC.exe 2.0.`;
        canonicalUrl = `${CANONICAL_ORIGIN}/notes/${toSlug(matchedSubject)}`;
        breadcrumbItems.push({ '@type': 'ListItem', position: 2, name: matchedSubject, item: canonicalUrl });
      }
    }
  }

  const safeTitle = escapeMeta(pageTitle);
  const safeDesc = escapeMeta(pageDesc);
  const safeUrl = escapeMeta(canonicalUrl);

  html = html
    .replace(/<title>[\s\S]*?<\/title>/i, `<title>${safeTitle}</title>`)
    .replace(/<meta name="description" content="[^"]*"\s*\/?>/i, `<meta name="description" content="${safeDesc}"/>`)
    .replace(/<link rel="canonical" href="[^"]*"\s*\/?>/i, `<link rel="canonical" href="${safeUrl}"/>`)
    .replace(/<meta property="og:title" content="[^"]*"\s*\/?>/i, `<meta property="og:title" content="${safeTitle}"/>`)
    .replace(/<meta property="og:description" content="[^"]*"\s*\/?>/i, `<meta property="og:description" content="${safeDesc}"/>`)
    .replace(/<meta property="og:url" content="[^"]*"\s*\/?>/i, `<meta property="og:url" content="${safeUrl}"/>`)
    .replace(/<meta name="twitter:title" content="[^"]*"\s*\/?>/i, `<meta name="twitter:title" content="${safeTitle}"/>`)
    .replace(/<meta name="twitter:description" content="[^"]*"\s*\/?>/i, `<meta name="twitter:description" content="${safeDesc}"/>`)
    .replace(/<meta name="twitter:url" content="[^"]*"\s*\/?>/i, `<meta name="twitter:url" content="${safeUrl}"/>`);

  if (breadcrumbItems.length > 1) {
    const breadcrumbLd = `<script type="application/ld+json">${JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: breadcrumbItems
    })}</script>`;
    html = html.replace('</head>', `${breadcrumbLd}\n</head>`);
  }

  return html;
}

// Endpoint to force re-sync notes without restarting
app.post('/api/sync-notes', (_req, res) => {
  try {
    notesData = buildNotesData();
    res.json({ success: true, count: notesData.length });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// API endpoint for resource notifications / changelog
app.get('/api/notifications', (_req, res) => {
  try {
    const notifPath = path.join(__dirname, 'notifications.json');
    let batches = [];
    if (fs.existsSync(notifPath)) {
      const raw = fs.readFileSync(notifPath, 'utf8');
      const parsed = JSON.parse(raw);
      batches = Array.isArray(parsed) ? parsed : (parsed.recentBatches || parsed.updates || []);
    }
    const totalCount = notesData?.length || 893;
    res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=3600');
    return res.json({
      success: true,
      generatedAt: new Date().toISOString(),
      totalResourcesTracked: totalCount,
      recentBatches: batches,
      updates: batches
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message, recentBatches: [], updates: [] });
  }
});

// API endpoint for notes
app.get('/api/notes', (req, res) => {
  const { stream, subject, category, tag, q } = req.query;
  let results = notesData;

  if (stream && typeof stream === 'string' && stream !== 'All') {
    results = results.filter(n => Array.isArray(n.streams) && n.streams.some((s: string) => s.toLowerCase() === stream.toLowerCase()));
  }
  if (subject && typeof subject === 'string' && subject !== 'All') {
    results = results.filter(n => n.subject.toLowerCase() === subject.toLowerCase());
  }
  if (category && typeof category === 'string' && category !== 'All') {
    results = results.filter(n => n.category.toLowerCase() === category.toLowerCase());
  }
  if (tag && typeof tag === 'string' && tag !== 'All') {
    results = results.filter(n => n.tag.toLowerCase() === tag.toLowerCase());
  }
  if (q && typeof q === 'string' && q.trim()) {
    const query = q.trim().toLowerCase();
    results = results.filter(n => 
      n.title.toLowerCase().includes(query) ||
      n.subject.toLowerCase().includes(query) ||
      n.category.toLowerCase().includes(query) ||
      (n.tag && n.tag.toLowerCase().includes(query))
    );
  }

  res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=3600');
  res.json({
    total: results.length,
    notes: results
  });
});

// Routes - serve route-aware SEO HTML for home, notes, stream, subject & workspace routes
app.get(['/', /^\/notes(?:\/.*)?$/, '/workspace'], (req, res) => {
  res.setHeader('Cache-Control', 'no-cache, must-revalidate');
  res.type('text/html; charset=utf-8').send(renderHtmlForRoute(req.path));
});

// Favicon aliases
app.get(['/favicon-for-light.svg', '/favicon-for-dark.svg'], (_req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.sendFile(path.join(__dirname, 'favicon.svg'));
});

// SEO & AdSense routes
app.get('/ads.txt', (_req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.type('text/plain').sendFile(path.join(__dirname, 'ads.txt'));
});

app.get('/robots.txt', (_req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.type('text/plain').sendFile(path.join(__dirname, 'robots.txt'));
});

app.get('/sitemap.xml', (_req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.type('application/xml').sendFile(path.join(__dirname, 'sitemap.xml'));
});

// Fallback endpoints for Vercel Analytics and Speed Insights in non-Vercel dev environments
app.get(['/_vercel/insights/script.js', '/_vercel/speed-insights/script.js'], (_req, res) => {
  res.type('application/javascript').send(`
    window.va = window.va || function () { (window.vaq = window.vaq || []).push(arguments); };
    window.si = window.si || function () { (window.siq = window.siq || []).push(arguments); };
  `);
});

app.post(['/_vercel/insights/view', '/_vercel/insights/event', '/_vercel/speed-insights/vitals'], (_req, res) => {
  res.status(204).end();
});

// Static assets with smart cache-control headers
app.use(express.static(__dirname, {
  extensions: ['html', 'htm'],
  index: 'index.html',
  setHeaders: (res, filePath) => {
    if (/\.(png|jpg|jpeg|webp|svg|ico|woff2)$/i.test(filePath)) {
      res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
    } else if (/\.(css|js)$/i.test(filePath)) {
      const reqUrl = String((res as any).req?.originalUrl || '');
      if (/[?&]v=/.test(reqUrl)) {
        res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
      } else {
        res.setHeader('Cache-Control', 'no-cache, must-revalidate');
      }
    } else if (/\.json$/i.test(filePath)) {
      res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=3600');
    }
  }
}));

// Guard: For missing asset files (JS, CSS, images, etc.), return 404 instead of HTML
app.use((req, res, next) => {
  if (/\.(js|css|json|svg|png|jpg|jpeg|gif|ico|woff|woff2|ttf|eot)$/i.test(req.path)) {
    return res.status(404).send('Asset not found');
  }
  next();
});

// Catch-all route to serve index.html for ISC.exe 2.0 Notes Hub
app.use((req, res) => {
  res.setHeader('Cache-Control', 'no-cache, must-revalidate');
  res.type('text/html; charset=utf-8').send(renderHtmlForRoute(req.path));
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`ISC.exe 2.0 Notes Hub server listening on port ${PORT}`);
});
