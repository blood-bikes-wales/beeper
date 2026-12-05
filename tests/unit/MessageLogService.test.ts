import type { Key } from "@google-cloud/datastore";

const mockSave = jest.fn();
const mockGet = jest.fn();
const mockDelete = jest.fn();
const mockKey = jest.fn((path: unknown[]) => ({ path }));

jest.mock("../../src/datastore", () => ({
	datastore: {
		key: (path: unknown[]) => mockKey(path),
		save: (...args: unknown[]) => mockSave(...args),
		get: (...args: unknown[]) => mockGet(...args),
		delete: (...args: unknown[]) => mockDelete(...args),
	},
}));

const MOCK_NOW = "2024-01-01T10:30:53.697Z";

jest.mock("../../src/utility", () => {
	const actual = jest.requireActual(
		"../../src/utility",
	) as typeof import("../../src/utility");
	return {
		__esModule: true,
		default: {
			getCurrentDate: jest.fn(() => MOCK_NOW),
			redactPhoneNumber: actual.default.redactPhoneNumber,
			formatPhoneNumber: actual.default.formatPhoneNumber,
		},
	};
});

import { MessageLogService } from "../../src/service/message-log.service";

const alert = {
	id: "<message-id@example.com>",
	body: "New Movement for Device KV25DZO NW Tracer - 276125737",
	from: "TracAlert <noreply@alltrac.co.uk>",
};

describe("MessageLogService", () => {
	beforeEach(() => {
		mockSave.mockReset();
		mockSave.mockResolvedValue(undefined);
		mockGet.mockReset();
		mockGet.mockResolvedValue([undefined]);
		mockDelete.mockReset();
		mockDelete.mockResolvedValue(undefined);
		mockKey.mockClear();
	});

	it("stores incoming requests with a 28-day expiry", async () => {
		const service = new MessageLogService();

		const key = await service.logIncomingRequest(alert);

		expect(key).toEqual({ path: ["IncomingRequest", alert.id] });
		expect(mockSave).toHaveBeenCalledWith({
			key: { path: ["IncomingRequest", alert.id] },
			data: {
				messageId: alert.id,
				body: alert.body,
				from: alert.from,
				receivedAt: expect.any(String),
				expiresAt: new Date("2024-01-29T10:30:53.697Z"),
			},
		});
	});

	it("stores outgoing messages with a 28-day expiry", async () => {
		const service = new MessageLogService();
		const requestKey = {
			path: ["IncomingRequest", alert.id],
		} as unknown as Key;

		await service.logOutgoingMessage(
			requestKey,
			"+447700900989",
			alert.from,
			alert.body,
		);

		expect(mockSave).toHaveBeenCalledWith({
			key: {
				path: ["IncomingRequest", alert.id, "OutgoingMessage"],
			},
			data: {
				to: "+447700900989",
				from: alert.from,
				body: alert.body,
				sentAt: expect.any(String),
				expiresAt: new Date("2024-01-29T10:30:53.697Z"),
			},
		});
	});
});
