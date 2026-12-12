import { expect, test } from "bun:test";
import { findKey, iconName, keyCookie } from "../src/core/key";

const none = { hash: "", search: "", stored: "", cookie: "" };

test("a link wins over what the phone kept, in the hash or the query", () => {
  expect(findKey({ ...none, hash: "#k=new1", stored: "old1", cookie: "timer-key=old2" })).toEqual({ key: "new1", from: "link" });
  expect(findKey({ ...none, search: "?k=new2", stored: "old1" })).toEqual({ key: "new2", from: "link" });
  expect(findKey({ ...none, search: "?x=1&k=new3" }).key).toBe("new3");
});

test("with no link the stored key is used, then the cookie", () => {
  expect(findKey({ ...none, stored: "abc", cookie: "timer-key=xyz" })).toEqual({ key: "abc", from: "kept" });
  expect(findKey({ ...none, cookie: "a=1; timer-key=xyz; b=2" })).toEqual({ key: "xyz", from: "kept" });
});

test("nothing, or rubbish, gives no key", () => {
  expect(findKey(none)).toEqual({ key: "", from: "none" });
  expect(findKey({ ...none, cookie: "timer-key=bad key!" }).key).toBe("");
  expect(findKey({ ...none, search: "?other=k=1" }).from).toBe("none");
});

test("the cookie round trips", () => {
  expect(findKey({ ...none, cookie: keyCookie("abc123").split(";")[0] }).key).toBe("abc123");
});

test("the icon is named after the day it was made", () => {
  expect(iconName(new Date(2026, 11, 12, 15, 0))).toBe("ST 12.12");
  expect(iconName(new Date(2027, 0, 3, 23, 59))).toBe("ST 3.1");
});
