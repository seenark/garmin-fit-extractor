/** iOS Safari only applies :active when the document has a touch listener. Install once. */
export function installPressFeedback(): void {
  document.addEventListener("touchstart", () => {}, { passive: true });
}
