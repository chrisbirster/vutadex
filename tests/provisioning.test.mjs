import test from "node:test";
import assert from "node:assert/strict";
import { validateCurrentCatalog } from "../scripts/catalog-check.mjs";
import { fixture, owner } from "./helpers.mjs";

test("Reopening an imported catalog never rolls back deleted or replaced photos", () => {
  const check = (photos, rows) =>
    validateCurrentCatalog(
      { data: JSON.stringify({ items: photos.map((photo) => ({ photo })) }) },
      rows,
      "a",
    );
  const row = (id, user_id = "a") => ({
    id,
    user_id,
    object_key: "users/" + user_id + "/photos/" + id,
  });
  assert.equal(check([], []), 0);
  assert.equal(check(["new"], [row("new"), row("unattached")]), 1);
  assert.throws(() => check(["new"], [row("new", "b")]));
  assert.throws(() =>
    check(["new"], [{ ...row("new"), object_key: "users/b/photos/new" }]),
  );
  assert.throws(() => check(["missing"], [row("old")]));
});
test("A partial import cannot issue or redeem login links", async (t) => {
  const { db, mail, requestToken, api } = fixture(t);
  const token = await requestToken();
  db.prepare(
    "DELETE FROM wardrobes WHERE user_id IN (SELECT id FROM users WHERE email=?)",
  ).run(owner);
  db.exec("DELETE FROM mail_limits");
  assert.equal(
    (await api("auth/request", { json: { email: owner } })).status,
    200,
  );
  assert.equal(mail.length, 1);
  assert.equal((await api("auth/confirm", { json: { token } })).status, 400);
});
