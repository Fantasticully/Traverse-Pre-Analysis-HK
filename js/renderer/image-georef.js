/**
 * 2-Point Helmert Site Plan / CAD Raster Image Georeferencing Renderer
 * Aligns any uploaded site plan image (PNG/JPG/SVG/CAD export) to true HK1980 Grid meters
 * using two control anchor pairs: Image Pixel (u, v) <-> World (E, N).
 */

class SiteImageGeoreferencer {
  constructor() {
    this.cachedSrc = null;
    this.cachedImg = null;
    this.onLoadCallback = null;
  }

  getImageElement(siteImage) {
    if (!siteImage?.dataUrl) return null;
    if (this.cachedSrc === siteImage.dataUrl && this.cachedImg?.complete) {
      return this.cachedImg;
    }
    if (this.cachedSrc !== siteImage.dataUrl) {
      this.cachedSrc = siteImage.dataUrl;
      const img = new Image();
      img.onload = () => {
        if (this.onLoadCallback) this.onLoadCallback();
      };
      img.src = siteImage.dataUrl;
      this.cachedImg = img;
    }
    return this.cachedImg?.complete ? this.cachedImg : null;
  }

  /**
   * Computes 2D similarity transform mapping image pixel (u, v) -> screen pixel (sx, sy)
   * given viewport worldToScreen(E, N) and calibration { p1Px:{u,v}, p1World:{E,N}, p2Px:{u,v}, p2World:{E,N} }.
   */
  drawSiteImage(ctx, siteImage, viewport) {
    const img = this.getImageElement(siteImage);
    if (!img) return;

    const cal = siteImage.calibration;
    if (!cal?.p1Px || !cal?.p1World || !cal?.p2Px || !cal?.p2World) {
      return;
    }

    const s1 = viewport.worldToScreen(cal.p1World.E, cal.p1World.N);
    const s2 = viewport.worldToScreen(cal.p2World.E, cal.p2World.N);

    const du = cal.p2Px.u - cal.p1Px.u;
    const dv = cal.p2Px.v - cal.p1Px.v;
    const imgSpan = Math.hypot(du, dv);
    if (imgSpan < 1e-3) return;

    const dsx = s2.x - s1.x;
    const dsy = s2.y - s1.y;
    const screenSpan = Math.hypot(dsx, dsy);

    const scale = screenSpan / imgSpan;
    const angleScreen = Math.atan2(dsy, dsx);
    const angleImg = Math.atan2(dv, du);
    const rot = angleScreen - angleImg;

    ctx.save();
    ctx.globalAlpha = Math.max(0.05, Math.min(1.0, Number(siteImage.opacity ?? 0.65)));
    ctx.translate(s1.x, s1.y);
    ctx.rotate(rot);
    ctx.scale(scale, scale);
    ctx.drawImage(img, -cal.p1Px.u, -cal.p1Px.v);
    ctx.restore();
  }

  /**
   * Inverse maps a screen click (sx, sy) back into image pixel coordinates (u, v)
   * so the user can re-pick calibration anchor points directly on the canvas!
   */
  screenToImagePixel(sx, sy, siteImage, viewport) {
    const cal = siteImage?.calibration;
    if (!cal?.p1Px || !cal?.p1World || !cal?.p2Px || !cal?.p2World) return null;

    const s1 = viewport.worldToScreen(cal.p1World.E, cal.p1World.N);
    const s2 = viewport.worldToScreen(cal.p2World.E, cal.p2World.N);

    const du = cal.p2Px.u - cal.p1Px.u;
    const dv = cal.p2Px.v - cal.p1Px.v;
    const imgSpan = Math.hypot(du, dv);
    const dsx = s2.x - s1.x;
    const dsy = s2.y - s1.y;
    const screenSpan = Math.hypot(dsx, dsy);
    if (imgSpan < 1e-3 || screenSpan < 1e-3) return null;

    const scale = screenSpan / imgSpan;
    const rot = Math.atan2(dsy, dsx) - Math.atan2(dv, du);
    const cosR = Math.cos(-rot);
    const sinR = Math.sin(-rot);

    const rx = (sx - s1.x) / scale;
    const ry = (sy - s1.y) / scale;

    return {
      u: cal.p1Px.u + rx * cosR - ry * sinR,
      v: cal.p1Px.v + rx * sinR + ry * cosR
    };
  }
}

export const imageGeoref = new SiteImageGeoreferencer();
