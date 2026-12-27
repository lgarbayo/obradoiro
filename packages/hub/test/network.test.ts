import { expect, test } from "vitest";
import { addressesOf, isPublic } from "../src/network.ts";

test.each([
  ["127.0.0.1", false],
  ["10.1.2.3", false],
  ["172.20.0.1", false],
  ["172.32.0.1", true],
  ["192.168.1.20", false],
  ["100.101.102.103", false],
  ["100.128.0.1", true],
  ["203.0.113.7", true],
  ["office.local", false],
])("tells whether %s is on the internet: %s", (address, expected) => {
  expect(isPublic(address)).toBe(expected);
});

test("other devices cannot reach what only listens on this machine", () => {
  expect(addressesOf("127.0.0.1")).toEqual([]);
  expect(addressesOf("100.101.102.103")).toEqual(["100.101.102.103"]);
  expect(addressesOf("0.0.0.0")).not.toContain("127.0.0.1");
});
