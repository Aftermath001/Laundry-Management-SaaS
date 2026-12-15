export type WhatsAppOrderStatus =
  | "pending"
  | "processing"
  | "ready"
  | "collected"
  | "delivered"
  | "cancelled";

export function normalizeWhatsAppPhone(phone: string): string | null {
  let digits = phone.replace(/\D/g, "");

  if (digits.startsWith("00")) {
    digits = digits.slice(2);
  }

  // Treat Kenyan mobile numbers entered without a country code as +254.
  if (digits.length === 10 && digits.startsWith("0")) {
    digits = `254${digits.slice(1)}`;
  } else if (/^[17]\d{8}$/.test(digits)) {
    digits = `254${digits}`;
  }

  return /^[1-9]\d{7,14}$/.test(digits) ? digits : null;
}

export function buildWhatsAppOrderMessage(input: {
  customerName: string;
  orderNumber: string;
  businessName: string;
  status: WhatsAppOrderStatus;
}): string {
  const customer = input.customerName.trim() || "there";
  const business = input.businessName.trim() || "our laundry team";

  const updates: Record<WhatsAppOrderStatus, string> = {
    pending: "We have received your laundry order.",
    processing: "Your laundry order is now being processed.",
    ready: "Your laundry order is ready. Please reply to arrange collection or delivery.",
    collected: "Your laundry order has been collected. Thank you.",
    delivered: "Your laundry order has been delivered. Thank you.",
    cancelled: "Your laundry order has been cancelled. Please contact us if you need assistance.",
  };

  return `Hello ${customer},\n\n${updates[input.status]}\n\nOrder: ${input.orderNumber}\n${business}\n\nThank you for choosing us.`;
}

export function buildWhatsAppOrderUrl(input: {
  phone: string;
  customerName: string;
  orderNumber: string;
  businessName: string;
  status: WhatsAppOrderStatus;
}): string | null {
  const phone = normalizeWhatsAppPhone(input.phone);
  if (!phone) return null;

  const url = new URL(`https://wa.me/${phone}`);
  url.searchParams.set("text", buildWhatsAppOrderMessage(input));
  return url.toString();
}
