const box = document.body.appendChild(document.createElement("div"));
box.textContent = "Run “Word count: Count” on an open file.";

async function count() {
  const file = await ayaz.read();
  if (!file) {
    return ayaz.toast("No file open");
  }
  const words = (file.selection || file.text).split(/\s+/).filter(Boolean).length;
  box.textContent = `${words} words in ${file.path.split("/").pop()}`;
  ayaz.setStatus(`${words} words`, "count");
  ayaz.showPanel();
}

ayaz.addCommand("count", "Count", count);
ayaz.setStatus("count words", "count");
