/* Save what the graph area shows: as a picture (PNG) or as the underlying numbers (CSV). */
(function () {
  const P = window.PDA;
  const csvCell = (v) => { const s = v == null ? "" : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const stamp = () => new Date().toISOString().slice(0, 10);
  const slug = (s) => (s || "data-splicer").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);

  function download(blob, name) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  function chartTitle(el, box) {
    const h = el.parentElement && el.parentElement.querySelector("h3");
    const top = box.querySelector("h2");
    return [top && top.textContent.trim(), h && h.textContent.trim()].filter(Boolean).join(" · ");
  }

  function collectRows(box) {
    const rows = [["Chart", "Series", "Place or year", "Value", "Index (first year = 100)"]];
    box.querySelectorAll(".fig, .bars-wrap").forEach((el) => {
      if (!el._exp || el.closest("[hidden]")) return;
      const t = chartTitle(el, box);
      el._exp.forEach((r) => rows.push([t, ...r]));
    });
    // the "snapshot" bars are plain HTML
    box.querySelectorAll(".snap").forEach((s) => {
      const t = s.querySelector("h3")?.textContent.trim().replace(/\s+/g, " ");
      s.querySelectorAll(".bar-row").forEach((r) => {
        const spans = r.children;
        rows.push([t, "", spans[0].textContent.trim().replace(/\s+/g, " "), spans[2].textContent.trim(), ""]);
      });
    });
    return rows;
  }

  function saveCSV(box) {
    const rows = collectRows(box);
    if (rows.length < 2) { alert("There is no chart data to save yet."); return; }
    rows.push([]);
    rows.push(["Sources"]);
    box.querySelectorAll(".sources li").forEach((li) => rows.push([li.textContent.trim().replace(/\s+/g, " ")]));
    rows.push(["Made with Data Splicer, " + location.origin]);
    download(new Blob(["﻿" + rows.map((r) => r.map(csvCell).join(",")).join("\n")], { type: "text/csv" }),
      `${slug(box.querySelector("h2")?.textContent)}-${stamp()}.csv`);
  }

  async function savePNG(box, btn) {
    const old = btn.textContent; btn.textContent = "Making picture…"; btn.disabled = true;
    try {
      const W = Math.ceil(box.getBoundingClientRect().width);
      const clone = box.cloneNode(true);
      // copy the look of every element into the clone (the picture can't see the page's stylesheet)
      const walk = (src, dst) => {
        const cs = getComputedStyle(src);
        if (cs.display === "none" || src.hidden) { dst.remove(); return; }
        for (let i = 0; i < cs.length; i++) dst.style.setProperty(cs[i], cs.getPropertyValue(cs[i]));
        dst.style.setProperty("animation", "none"); dst.style.setProperty("transition", "none");
        if (dst.classList && dst.classList.contains("ln")) dst.style.setProperty("stroke-dasharray", "none");
        const sk = [...src.children], dk = [...dst.children];
        sk.forEach((s, i) => walk(s, dk[i]));
      };
      walk(box, clone);
      clone.querySelectorAll(".export-bar, .seg, button[data-actual], details.notes, .term-tip").forEach((n) => n.remove());
      clone.style.width = W + "px"; clone.style.boxSizing = "border-box"; clone.style.background = "#ffffff"; clone.style.margin = "0";
      clone.querySelectorAll("svg").forEach((s) => s.setAttribute("xmlns", "http://www.w3.org/2000/svg"));
      const foot = document.createElement("div");
      foot.style.cssText = "font:12px sans-serif;color:#666;padding:8px 18px 12px";
      foot.textContent = "Made with Data Splicer · " + location.host;
      clone.appendChild(foot);
      const holder = document.createElement("div");
      holder.style.cssText = `position:fixed;left:-99999px;top:0;width:${W}px`;
      holder.appendChild(clone); document.body.appendChild(holder);
      const H = Math.ceil(clone.getBoundingClientRect().height);
      const xml = new XMLSerializer().serializeToString(clone);
      holder.remove();
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><foreignObject width="100%" height="100%"><div xmlns="http://www.w3.org/1999/xhtml">${xml}</div></foreignObject></svg>`;
      const img = new Image();
      await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error("render failed")); img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg); });
      const k = 2, cv = document.createElement("canvas");
      cv.width = W * k; cv.height = H * k;
      const g = cv.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, cv.width, cv.height); g.scale(k, k); g.drawImage(img, 0, 0);
      const blob = await new Promise((r) => cv.toBlob(r, "image/png"));
      if (!blob) throw new Error("no image");
      download(blob, `${slug(box.querySelector("h2")?.textContent)}-${stamp()}.png`);
    } catch (e) {
      console.error(e);
      alert("Sorry, the picture couldn't be made in this browser. Try Save data (CSV) instead.");
    }
    btn.textContent = old; btn.disabled = false;
  }

  function attach(box) {
    if (!box || box.querySelector(".export-bar")) return;
    const bar = document.createElement("div");
    bar.className = "export-bar";
    bar.innerHTML = `<span class="muted small">Save this:</span> <button class="chip" data-png>Picture (PNG)</button> <button class="chip" data-csv>Data (CSV)</button>`;
    bar.querySelector("[data-png]").onclick = (e) => savePNG(box, e.target);
    bar.querySelector("[data-csv]").onclick = () => saveCSV(box);
    const src = box.querySelector(".sources");
    src ? box.insertBefore(bar, src) : box.appendChild(bar);
  }

  window.PDAExport = { attach, collectRows };
})();
