// Local files need a classic script to retain access to their original browser storage.
{
  const entry = document.createElement("script");
  if (location.protocol === "file:") {
    entry.src = "app.file.js";
  } else {
    entry.type = "module";
    entry.src = "main.js";
  }
  document.head.append(entry);
}
