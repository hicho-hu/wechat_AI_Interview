const catalog = require("../../data/job-functions.js");
const jobFunctionGroups = catalog.groups;
const jobFunctionSource = {
  name: catalog.source,
  url: catalog.sourceUrl,
  retrievedAt: catalog.retrievedAt,
};
const functions = [];
for (const category of jobFunctionGroups) {
  for (const subcategory of category.children) {
    for (const item of subcategory.children) {
      functions.push({
        ...item,
        categoryCode: category.code,
        categoryName: category.name,
        subcategoryCode: subcategory.code,
        subcategoryName: subcategory.name,
      });
    }
  }
}
function filterJobFunctions(options = {}) {
  const query = (options.search || "").trim().toLocaleLowerCase();
  const matching = functions.filter(
    (item) =>
      (!options.categoryCode || item.categoryCode === options.categoryCode) &&
      (!options.subcategoryCode ||
        item.subcategoryCode === options.subcategoryCode) &&
      `${item.name} ${item.categoryName} ${item.subcategoryName}`
        .toLocaleLowerCase()
        .includes(query),
  );
  return [...new Map(matching.map((item) => [item.code, item])).values()];
}
function restoreFunctions(selected = []) {
  const restored = [];
  for (const item of selected.slice(0, 3)) {
    if (!item || typeof item !== "object") continue;
    const found = functions.find(
      (role) =>
        role.code === item.code &&
        (!item.categoryCode || role.categoryCode === item.categoryCode) &&
        (!item.subcategoryCode ||
          role.subcategoryCode === item.subcategoryCode),
    );
    if (found && !restored.some((role) => role.code === found.code))
      restored.push(found);
  }
  return restored;
}
module.exports = {
  jobFunctionGroups,
  jobFunctionSource,
  filterJobFunctions,
  restoreFunctions,
};
