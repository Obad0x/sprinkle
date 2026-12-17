import { createApp } from "../src/app";

describe("createApp", () => {
  it("builds the express app", () => {
    expect(createApp()).toBeDefined();
  });
});
