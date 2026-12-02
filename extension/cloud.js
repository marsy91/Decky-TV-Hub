// Cloud gaming sites (Xbox Cloud Gaming, GeForce NOW, Luna, Boosteroid) offer their
// best quality, and sometimes only work at all, on Windows browsers. This makes the
// page see Microsoft Edge on Windows. background.js sends the same identity in the
// request headers. Runs in the page world before the site's own scripts.
(() => {
  const major = (navigator.userAgent.match(/Chrome\/(\d+)/) || [])[1] || '131';
  const ua = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36 Edg/${major}.0.0.0`;
  const brands = [
    { brand: 'Microsoft Edge', version: major },
    { brand: 'Chromium', version: major },
    { brand: 'Not_A Brand', version: '24' },
  ];
  const uaData = {
    brands, mobile: false, platform: 'Windows',
    getHighEntropyValues: async (hints) => {
      const all = {
        brands, mobile: false, platform: 'Windows', platformVersion: '15.0.0', architecture: 'x86', bitness: '64',
        model: '', uaFullVersion: `${major}.0.0.0`,
        fullVersionList: brands.map((b) => ({ brand: b.brand, version: `${b.version}.0.0.0` })),
      };
      const out = { brands, mobile: false, platform: 'Windows' };
      (hints || []).forEach((h) => { if (h in all) out[h] = all[h]; });
      return out;
    },
    toJSON() { return { brands, mobile: false, platform: 'Windows' }; },
  };
  const define = (name, value) => {
    try { Object.defineProperty(Navigator.prototype, name, { get: () => value, configurable: true }); } catch (_) {}
  };
  define('userAgent', ua);
  define('appVersion', ua.replace(/^Mozilla\//, ''));
  define('platform', 'Win32');
  define('userAgentData', uaData);
})();
