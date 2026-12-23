const icons = import.meta.glob("./generated-redemption/icons/**/*.svg", {
  eager: true,
  query: "?url",
  import: "default",
});

export default Object.fromEntries(
  Object.entries(icons).map(([key, url]) => [
    key.replace("./generated-redemption/icons/", "./"),
    url,
  ]),
);
