import { describe, expect, it } from "vitest";
import { classifyError } from "./api";

describe("API error classification", () => {
  it("auth errors (401)", () => {
    expect(classifyError(401, null)).toMatchObject({ kind: "auth" });
    expect(classifyError(401, null).message).toContain("sign in");
  });

  it("validation errors keep field-level messages", () => {
    const body = { errors: [{ field: "email", message: "Email already registered" }, { field: "password", message: "too short" }] };
    const { kind, message } = classifyError(400, body);
    expect(kind).toBe("validation");
    expect(message).toBe("Email already registered");
  });

  it("not found (404)", () => {
    expect(classifyError(404, null).kind).toBe("notFound");
  });

  it("server errors (5xx) differ from client errors (4xx)", () => {
    expect(classifyError(502, null).kind).toBe("server");
    expect(classifyError(422, null).kind).toBe("client");
  });
});
