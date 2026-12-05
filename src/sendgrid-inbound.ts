import Busboy from "busboy";

const ALLTRAC_FROM_PATTERN = /@alltrac\.co\.uk\b/i;

export function parseMultipartFields(
	contentType: string,
	body: Buffer,
): Promise<Record<string, string>> {
	return new Promise((resolve, reject) => {
		const fields: Record<string, string> = {};
		const bb = Busboy({ headers: { "content-type": contentType } });

		bb.on("field", (name, value) => {
			fields[name] = value;
		});
		bb.on("error", reject);
		bb.on("close", () => resolve(fields));
		bb.end(body);
	});
}

export function isAlltracSender(from: string | undefined): boolean {
	if (!from) {
		return false;
	}
	return ALLTRAC_FROM_PATTERN.test(from);
}

export function extractMessageId(
	headers: string | undefined,
): string | undefined {
	if (!headers) {
		return undefined;
	}

	const match = headers.match(/^Message-ID:\s*(.+)$/im);
	if (!match?.[1]) {
		return undefined;
	}

	return match[1].trim();
}
