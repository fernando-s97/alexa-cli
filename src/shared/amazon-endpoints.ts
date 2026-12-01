// Explicit Amazon retail domains; never accept a caller-selected arbitrary host.
const AMAZON_PAGES = new Set([
  'amazon.com', 'amazon.com.br', 'amazon.ca', 'amazon.com.mx', 'amazon.co.uk',
  'amazon.de', 'amazon.fr', 'amazon.it', 'amazon.es', 'amazon.nl', 'amazon.se',
  'amazon.pl', 'amazon.com.be', 'amazon.ie', 'amazon.in', 'amazon.co.jp',
  'amazon.com.au', 'amazon.sg', 'amazon.ae', 'amazon.sa', 'amazon.com.tr',
  'amazon.eg', 'amazon.cn', 'amazon.co.za',
]);

export function isAmazonPage(value: string): boolean {
  return AMAZON_PAGES.has(value);
}

export function isAmazonHost(value: string): boolean {
  const host = value.toLowerCase();
  return [...AMAZON_PAGES, 'amazonalexa.com'].some(page => host === page || host.endsWith('.' + page))
    && /^[a-z0-9.-]+$/.test(host);
}

export function isAmazonServiceUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port
      && url.pathname === '/' && !url.search && !url.hash
      && isAmazonHost(url.hostname);
  } catch {
    return false;
  }
}
