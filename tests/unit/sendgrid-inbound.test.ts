import {
	extractMessageId,
	isAlltracSender,
	parseMultipartFields,
} from "../../src/sendgrid-inbound";

const BOUNDARY = "xYzZY";

function buildMultipart(fields: Record<string, string>): Buffer {
	const parts = Object.entries(fields).map(
		([name, value]) =>
			`--${BOUNDARY}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
	);
	return Buffer.from(`${parts.join("")}--${BOUNDARY}--\r\n`);
}

describe("sendgrid-inbound", () => {
	it("parses multipart fields", async () => {
		const body = buildMultipart({
			from: "TracAlert <noreply@alltrac.co.uk>",
			subject: "New Movement for Device KV25DZO NW Tracer - 276125737",
		});

		const fields = await parseMultipartFields(
			`multipart/form-data; boundary=${BOUNDARY}`,
			body,
		);

		expect(fields.from).toBe("TracAlert <noreply@alltrac.co.uk>");
		expect(fields.subject).toBe(
			"New Movement for Device KV25DZO NW Tracer - 276125737",
		);
	});

	it("accepts Alltrac senders", () => {
		expect(isAlltracSender("TracAlert <noreply@alltrac.co.uk>")).toBe(true);
		expect(isAlltracSender("someone@bloodbikes.wales")).toBe(false);
		expect(isAlltracSender(undefined)).toBe(false);
	});

	it("extracts Message-ID from headers", () => {
		const headers = [
			"From: TracAlert <noreply@alltrac.co.uk>",
			"Message-ID: <alert-123@alltrac.co.uk>",
			"Subject: New Movement for Device KV25DZO NW Tracer - 276125737",
		].join("\n");

		expect(extractMessageId(headers)).toBe("<alert-123@alltrac.co.uk>");
		expect(extractMessageId(undefined)).toBeUndefined();
	});
});
