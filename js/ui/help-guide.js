/**
 * Contextual `?` Step Help Popovers & Comprehensive User Guide Modal Controller
 * Explains:
 * - Step-by-step traverse design workflow
 * - Exact mathematical & visual effects of modifying every instrument/network number
 * - How to tighten vs. loosen traverse accuracy & redundancy requirements
 * - Map, mouse, keyboard, and mobile/tablet touch gestures (including `✂ Disconnect Link`)
 */

export function initHelpAndGuide() {
  // 1. Wire all inline `?` help toggle buttons on sidebar steps & analytics cards
  document.querySelectorAll("[data-help-toggle]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const targetId = `help-${btn.dataset.helpToggle}`;
      const box = document.getElementById(targetId);
      if (!box) return;
      const willOpen = box.classList.contains("hidden");
      box.classList.toggle("hidden", !willOpen);
      btn.classList.toggle("active", willOpen);
    });
  });

  // 2. Wire full User Guide & Guidelines Modal (`#user-guide-modal`)
  const modal = document.getElementById("user-guide-modal");
  const openBtn = document.getElementById("btn-open-guide-modal");
  const closeBtn = document.getElementById("btn-close-guide-modal");

  if (!modal || !openBtn) return;

  const openGuide = (tabId = null) => {
    if (tabId) switchGuideTab(tabId);
    modal.classList.remove("hidden");
  };

  openBtn.addEventListener("click", () => openGuide());
  if (closeBtn) closeBtn.addEventListener("click", () => modal.classList.add("hidden"));
  modal.addEventListener("click", (e) => {
    if (e.target === modal) modal.classList.add("hidden");
  });

  // Guide Modal internal tabs
  const tabBtns = modal.querySelectorAll("[data-guide-tab]");
  const tabPanes = modal.querySelectorAll("[data-guide-pane]");

  function switchGuideTab(tabId) {
    tabBtns.forEach((b) => b.classList.toggle("active", b.dataset.guideTab === tabId));
    tabPanes.forEach((p) => p.classList.toggle("hidden", p.dataset.guidePane !== tabId));
  }

  tabBtns.forEach((btn) => {
    btn.addEventListener("click", () => switchGuideTab(btn.dataset.guideTab));
  });

  // Allow any inline "Read full guide ->" link inside `?` boxes to jump straight to a Guide tab
  document.querySelectorAll("[data-open-guide-tab]").forEach((lnk) => {
    lnk.addEventListener("click", (e) => {
      e.preventDefault();
      openGuide(lnk.dataset.openGuideTab);
    });
  });
}
