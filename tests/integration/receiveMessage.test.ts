import { getTestServer } from "@google-cloud/functions-framework/testing";
import nock from "nock";
import supertest from "supertest";
import { datastore } from "../../src/datastore";
import dutyTrusteeDirectoryFixture from "../fixtures/directory-search-108235-export.json";
import controllerDirectoryFixture from "../fixtures/directory-search-180262-export.json";
import rotaFixture from "../fixtures/rota-export.json";

const MOCK_CURRENT_DATE = "2024-01-01T10:30:53.697Z";
const MOCK_ROTA_DAY = "2024-01-01";
const MESSAGE_ID = "<alert-123@alltrac.co.uk>";
const BOUNDARY = "xYzZY";

const datastoreKeysToClean = [
	datastore.key(["IncomingRequest", MESSAGE_ID]),
	datastore.key(["ThreeRingsCache", `rota-${MOCK_ROTA_DAY}`]),
	datastore.key(["ThreeRingsCache", "volunteer-180262"]),
	datastore.key(["ThreeRingsCache", "volunteer-108235"]),
];

const mockMessagesCreate = jest.fn().mockResolvedValue({ sid: "SM_mock" });

jest.mock("twilio", () => {
	const twilioFn = Object.assign(
		jest.fn(() => ({
			messages: {
				create: mockMessagesCreate,
			},
		})),
		{
			validateRequest: jest.fn().mockReturnValue(true),
			getExpectedTwilioSignature: jest
				.fn()
				.mockReturnValue("expected-signature"),
		},
	);
	return {
		__esModule: true,
		default: twilioFn,
	};
});

function buildMultipart(fields: Record<string, string>): Buffer {
	const parts = Object.entries(fields).map(
		([name, value]) =>
			`--${BOUNDARY}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
	);
	return Buffer.from(`${parts.join("")}--${BOUNDARY}--\r\n`);
}

function postSendGridWebhook(fields: Record<string, string>) {
	return supertest(getTestServer("receiveMessage"))
		.post("/")
		.set("Content-Type", `multipart/form-data; boundary=${BOUNDARY}`)
		.send(buildMultipart(fields));
}

jest.mock("../../src/utility", () => {
	const actual = jest.requireActual(
		"../../src/utility",
	) as typeof import("../../src/utility");
	const { redactPhoneNumber, formatPhoneNumber } = actual.default;

	return {
		__esModule: true,
		default: {
			getCurrentDate: jest.fn(() => MOCK_CURRENT_DATE),
			redactPhoneNumber,
			formatPhoneNumber,
		},
	};
});

describe("receiveMessage", () => {
	const originalAllowNonAlltrac = process.env.ALLOW_NON_ALLTRAC_SENDERS;

	beforeAll(() => {
		require("../../src/functions/receiveMessage");
	});

	beforeEach(async () => {
		delete process.env.ALLOW_NON_ALLTRAC_SENDERS;
		const ancestor = datastore.key(["IncomingRequest", MESSAGE_ID]);
		const [outgoing] = await datastore.runQuery(
			datastore.createQuery("OutgoingMessage").hasAncestor(ancestor),
		);
		const outgoingKeys = outgoing.flatMap((entity) => {
			const key = entity[datastore.KEY];
			return key ? [key] : [];
		});
		await datastore.delete([...datastoreKeysToClean, ...outgoingKeys]);
	});

	afterEach(() => {
		nock.cleanAll();
		mockMessagesCreate.mockClear();
		if (originalAllowNonAlltrac === undefined) {
			delete process.env.ALLOW_NON_ALLTRAC_SENDERS;
			return;
		}
		process.env.ALLOW_NON_ALLTRAC_SENDERS = originalAllowNonAlltrac;
	});

	it("returns 204 when Three Rings rota export succeeds", async () => {
		nock("https://www.3r.org.uk")
			.get("/stats/export_rotas.json")
			.query({ start_date: MOCK_ROTA_DAY, end_date: MOCK_ROTA_DAY })
			.reply(200, rotaFixture);

		nock("https://www.3r.org.uk")
			.get("/directory/180262?format=json")
			.reply(200, controllerDirectoryFixture);

		nock("https://www.3r.org.uk")
			.get("/directory/108235?format=json")
			.reply(200, dutyTrusteeDirectoryFixture);

		const INCOMING_SUBJECT =
			"New Movement for Device KV25DZO NW Tracer - 276125737";
		const INCOMING_FROM = "TracAlert <noreply@alltrac.co.uk>";

		await postSendGridWebhook({
			from: INCOMING_FROM,
			subject: INCOMING_SUBJECT,
			headers: `Message-ID: ${MESSAGE_ID}\nSubject: ${INCOMING_SUBJECT}`,
			text: "A new Event has been created",
		}).expect(204);

		expect(mockMessagesCreate).toHaveBeenCalledTimes(1);
		expect(mockMessagesCreate).toHaveBeenCalledWith({
			body: INCOMING_SUBJECT,
			from: "BBWales",
			to: "+447700900989",
		});

		const [incomingRequest] = await datastore.get(
			datastore.key(["IncomingRequest", MESSAGE_ID]),
		);
		expect(incomingRequest).toMatchObject({
			messageId: MESSAGE_ID,
			body: INCOMING_SUBJECT,
			from: INCOMING_FROM,
		});
		expect(incomingRequest.expiresAt).toEqual(
			new Date("2024-01-29T10:30:53.697Z"),
		);

		const [outgoingMessages] = await datastore.runQuery(
			datastore
				.createQuery("OutgoingMessage")
				.hasAncestor(datastore.key(["IncomingRequest", MESSAGE_ID])),
		);
		expect(outgoingMessages).toHaveLength(1);
		expect(outgoingMessages[0]?.expiresAt).toEqual(
			new Date("2024-01-29T10:30:53.697Z"),
		);

		const [rotaCache] = await datastore.get(
			datastore.key(["ThreeRingsCache", `rota-${MOCK_ROTA_DAY}`]),
		);
		expect(rotaCache).toBeDefined();
		expect(rotaCache.expiresAt).toEqual(new Date("2024-01-02T10:30:53.697Z"));

		const [controllerCache] = await datastore.get(
			datastore.key(["ThreeRingsCache", "volunteer-180262"]),
		);
		expect(controllerCache).toBeDefined();
		expect(controllerCache.expiresAt).toEqual(
			new Date("2024-01-02T10:30:53.697Z"),
		);

		const [trusteeCache] = await datastore.get(
			datastore.key(["ThreeRingsCache", "volunteer-108235"]),
		);
		expect(trusteeCache).toBeDefined();
		expect(trusteeCache.expiresAt).toEqual(
			new Date("2024-01-02T10:30:53.697Z"),
		);
	});

	it("ignores non-Alltrac senders", async () => {
		await postSendGridWebhook({
			from: "Ethan <e.fflynn-harding@bloodbikes.wales>",
			subject: "New Movement for Device KV25DZO NW Tracer - 276125737",
			headers: `Message-ID: ${MESSAGE_ID}`,
		}).expect(204);

		expect(mockMessagesCreate).not.toHaveBeenCalled();
	});

	it("uses cached Three Rings data on a repeat request", async () => {
		await datastore.save([
			{
				key: datastore.key(["ThreeRingsCache", `rota-${MOCK_ROTA_DAY}`]),
				data: [
					{
						name: "data",
						value: JSON.stringify(rotaFixture),
						excludeFromIndexes: true,
					},
					{
						name: "expiresAt",
						value: new Date("2024-01-02T10:30:53.697Z"),
					},
				],
			},
			{
				key: datastore.key(["ThreeRingsCache", "volunteer-180262"]),
				data: [
					{
						name: "data",
						value: JSON.stringify(controllerDirectoryFixture),
						excludeFromIndexes: true,
					},
					{
						name: "expiresAt",
						value: new Date("2024-01-02T10:30:53.697Z"),
					},
				],
			},
			{
				key: datastore.key(["ThreeRingsCache", "volunteer-108235"]),
				data: [
					{
						name: "data",
						value: JSON.stringify(dutyTrusteeDirectoryFixture),
						excludeFromIndexes: true,
					},
					{
						name: "expiresAt",
						value: new Date("2024-01-02T10:30:53.697Z"),
					},
				],
			},
		]);

		const INCOMING_SUBJECT =
			"New Low Vehicle Battery for Device LF73BBR East Tracer - 276129378";
		const INCOMING_FROM = "TracAlert <noreply@alltrac.co.uk>";

		await postSendGridWebhook({
			from: INCOMING_FROM,
			subject: INCOMING_SUBJECT,
			headers: `Message-ID: ${MESSAGE_ID}\nSubject: ${INCOMING_SUBJECT}`,
		}).expect(204);

		expect(nock.pendingMocks()).toHaveLength(0);
		expect(mockMessagesCreate).toHaveBeenCalledTimes(1);
	});

	it("refetches Three Rings rota data when the cache TTL has expired", async () => {
		await datastore.save([
			{
				key: datastore.key(["ThreeRingsCache", `rota-${MOCK_ROTA_DAY}`]),
				data: [
					{
						name: "data",
						value: JSON.stringify({ shifts: [] }),
						excludeFromIndexes: true,
					},
					{
						name: "expiresAt",
						value: new Date("2024-01-01T10:30:53.697Z"),
					},
				],
			},
			{
				key: datastore.key(["ThreeRingsCache", "volunteer-180262"]),
				data: [
					{
						name: "data",
						value: JSON.stringify(controllerDirectoryFixture),
						excludeFromIndexes: true,
					},
					{
						name: "expiresAt",
						value: new Date("2024-01-02T10:30:53.697Z"),
					},
				],
			},
			{
				key: datastore.key(["ThreeRingsCache", "volunteer-108235"]),
				data: [
					{
						name: "data",
						value: JSON.stringify(dutyTrusteeDirectoryFixture),
						excludeFromIndexes: true,
					},
					{
						name: "expiresAt",
						value: new Date("2024-01-02T10:30:53.697Z"),
					},
				],
			},
		]);

		nock("https://www.3r.org.uk")
			.get("/stats/export_rotas.json")
			.query({ start_date: MOCK_ROTA_DAY, end_date: MOCK_ROTA_DAY })
			.reply(200, rotaFixture);

		await postSendGridWebhook({
			from: "TracAlert <noreply@alltrac.co.uk>",
			subject: "New Movement for Device KV25DZO NW Tracer - 276125737",
			headers: `Message-ID: ${MESSAGE_ID}`,
		}).expect(204);

		expect(nock.pendingMocks()).toHaveLength(0);
		expect(mockMessagesCreate).toHaveBeenCalledTimes(1);

		const [rotaCache] = await datastore.get(
			datastore.key(["ThreeRingsCache", `rota-${MOCK_ROTA_DAY}`]),
		);
		expect(rotaCache.expiresAt).toEqual(new Date("2024-01-02T10:30:53.697Z"));
		expect(JSON.parse(rotaCache.data as string)).toEqual(rotaFixture);
	});
});
