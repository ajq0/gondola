const counts = {};
for (const item of input) {
  const key = item.type;
  counts[key] = (counts[key] ?? 0) + 1;
}
return counts;
