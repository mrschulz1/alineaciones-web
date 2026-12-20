.const REDIRECTS_301 = {
  "/contact-1": "/contacto/",
  "/contact-1/": "/contacto/",
  "/service-page/alineaci%C3%B3n-y-balanceo": "/servicios/alineacion-y-balanceo/",
  "/service-page/alineación-y-balanceo": "/servicios/alineacion-y-balanceo/",
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    let decodedPath = url.pathname;
    try {
      decodedPath = decodeURIComponent(url.pathname);
    } catch {}

    const target = REDIRECTS_301[url.pathname] || REDIRECTS_301[decodedPath];
    if (target) {
      return Response.redirect(new URL(target, url.origin).toString(), 301);
    }

    return env.ASSETS.fetch(request);
  },
};