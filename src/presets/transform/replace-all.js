const from = "old";
const to = "new";
const replace = (value) => {
  if (value === from) return to;
  if (Array.isArray(value)) return value.map(replace);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, replace(child)]));
  }
  return value;
};
return replace(input);
