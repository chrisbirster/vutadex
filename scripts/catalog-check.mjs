import assert from "node:assert/strict";

// Only the current user's references matter when reopening an existing closet.
// A photo may have been deleted or replaced since the first import.
export function validateCurrentCatalog(current, rows, userId) {
  const items = JSON.parse(current.data).items;
  assert(Array.isArray(items), "Could not read the saved inventory.");
  const index = new Map(rows.map((p) => [p.id, p]));
  for (const { photo } of items) {
    const row = index.get(photo);
    assert(
      row &&
        row.user_id === userId &&
        row.object_key === "users/" + userId + "/photos/" + photo,
      "A saved item is missing an owner-scoped photo. No inventory changes were made.",
    );
  }
  return items.length;
}
