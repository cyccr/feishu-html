let observer;

// Re-scan on client-side navigation. Once opened, keep the reader and its page
// position until the article is left. Search excerpts don't start PDF workers.
export function observePdfPreviews() {
  observer?.disconnect();
  observer = undefined;
  const frames = document.querySelectorAll('main .vp-doc iframe[data-pdfjs-src]');
  if (!frames.length) return;
  function load(frame) {
    frame.src = frame.getAttribute('data-pdfjs-src');
    frame.removeAttribute('data-pdfjs-src');
  }
  if (!window.IntersectionObserver) {
    frames.forEach(load);
    return;
  }
  observer = new window.IntersectionObserver((entries, watching) => {
    if (watching !== observer) return;
    for (const { target, isIntersecting } of entries) {
      if (isIntersecting && target.hasAttribute('data-pdfjs-src')) {
        watching.unobserve(target);
        load(target);
      }
    }
  }, { rootMargin: '200px 0px' });
  frames.forEach(frame => observer.observe(frame));
}
