import { describe, expect, it } from "vitest";
import {
  buildWhatsAppOrderMessage,
  buildWhatsAppOrderUrl,
  normalizeWhatsAppPhone,
} from "./whatsapp";

describe("normalizeWhatsAppPhone", () => {
  it("normalizes Kenyan mobile numbers", () => {
    expect(normalizeWhatsAppPhone("0712 345 678")).toBe("254712345678");
    expect(normalizeWhatsAppPhone("0112-345-678")).toBe("254112345678");
    expect(normalizeWhatsAppPhone("+254 712 345 678")).toBe("254712345678");
    expect(normalizeWhatsAppPhone("00254 712 345 678")).toBe("254712345678");
  });

  it("keeps valid international numbers", () => {
    expect(normalizeWhatsAppPhone("+1 (415) 555-2671")).toBe("14155552671");
  });

  it("rejects incomplete or invalid numbers", () => {
    expect(normalizeWhatsAppPhone("07123")).toBeNull();
    expect(normalizeWhatsAppPhone("not a phone")).toBeNull();
  });
});

describe("buildWhatsAppOrderUrl", () => {
  it("builds an encoded ready-for-collection message", () => {
    const result = buildWhatsAppOrderUrl({
      phone: "0712345678",
      customerName: "Grace Wanjiku",
      orderNumber: "LF-001",
      businessName: "Kamua Leo",
      status: "ready",
    });

    expect(result).not.toBeNull();
    const url = new URL(result!);
    expect(url.origin + url.pathname).toBe("https://wa.me/254712345678");
    expect(url.searchParams.get("text")).toContain(
      "Your laundry order is ready. Please reply to arrange collection or delivery.",
    );
    expect(url.searchParams.get("text")).toContain("LF-001");
    expect(url.searchParams.get("text")).toContain("Kamua Leo");
  });

  it("does not create a link for an invalid phone number", () => {
    expect(
      buildWhatsAppOrderUrl({
        phone: "123",
        customerName: "Grace",
        orderNumber: "LF-001",
        businessName: "Kamua Leo",
        status: "ready",
      }),
    ).toBeNull();
  });
});
