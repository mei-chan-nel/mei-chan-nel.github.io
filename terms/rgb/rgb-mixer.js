(() => {
  "use strict";

  function mount(mixer) {
    if (!mixer.disabled) return;
    const preview = mixer.querySelector("[data-rgb-preview]");
    const rgbValue = mixer.querySelector("[data-rgb-value]");
    const channels = [...mixer.querySelectorAll(".rgb-mixer__row")].map((row) => ({
      input: row.querySelector("input"),
      output: row.querySelector("output"),
    }));

    function updateColor() {
      const values = channels.map(({ input, output }) => {
        output.value = input.value;
        return input.value;
      });
      preview.style.backgroundColor = `rgb(${values.join(", ")})`;
      rgbValue.value = `RGB(${values.join(", ")})`;
    }

    channels.forEach(({ input }) => input.addEventListener("input", updateColor));
    updateColor();
    mixer.disabled = false;
  }

  window.StudyAtlasRgbMixer = mount;
  document.querySelectorAll("[data-rgb-mixer]").forEach(mount);
})();
