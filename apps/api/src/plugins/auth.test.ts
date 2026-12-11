import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSupabaseClient } from "../config/supabase";
import { registerAuth } from "./auth";

vi.mock("../config/supabase", () => ({
  createSupabaseClient: vi.fn(),
}));

const mockedCreateSupabaseClient = vi.mocked(createSupabaseClient);

describe("Authentication plugin", () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    vi.clearAllMocks();
    app = Fastify();

    await registerAuth(app);

    app.get(
      "/protected",
      { preHandler: app.authenticate },
      async () => ({
        success: true,
        message: "Authenticated.",
      }),
    );
  });

  afterEach(async () => {
    await app.close();
  });

  it("rejects requests without an authorization header", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/protected",
    });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({
      success: false,
      message: "Authentication required.",
    });

    expect(mockedCreateSupabaseClient).not.toHaveBeenCalled();
  });

  it("rejects an empty bearer token", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/protected",
      headers: {
        authorization: "Bearer ",
      },
    });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({
      success: false,
      message: "Invalid authentication token.",
    });
  });

  it("rejects invalid or expired tokens", async () => {
    mockedCreateSupabaseClient.mockReturnValue({
      auth: {
        getUser: vi.fn().mockResolvedValue({
          data: { user: null },
          error: { message: "Invalid token" },
        }),
      },
    } as never);

    const response = await app.inject({
      method: "GET",
      url: "/protected",
      headers: {
        authorization: "Bearer invalid-token",
      },
    });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({
      success: false,
      message: "Invalid or expired authentication token.",
    });
  });

  it("allows requests with a valid token", async () => {
    mockedCreateSupabaseClient.mockReturnValue({
      auth: {
        getUser: vi.fn().mockResolvedValue({
          data: {
            user: {
              id: "test-user-id",
              email: "test@example.com",
            },
          },
          error: null,
        }),
      },
    } as never);

    const response = await app.inject({
      method: "GET",
      url: "/protected",
      headers: {
        authorization: "Bearer valid-token",
      },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      success: true,
      message: "Authenticated.",
    });

    expect(mockedCreateSupabaseClient).toHaveBeenCalledWith("valid-token");
  });

  it("returns 503 when the authentication service is unavailable", async () => {
    mockedCreateSupabaseClient.mockImplementation(() => {
      throw new Error("Supabase unavailable");
    });

    const response = await app.inject({
      method: "GET",
      url: "/protected",
      headers: {
        authorization: "Bearer valid-token",
      },
    });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({
      success: false,
      message: "Authentication service is unavailable.",
    });
  });
});
