import type { Request, Response } from "@google-cloud/functions-framework";
import * as functions from "@google-cloud/functions-framework";
import Config from "../config";
import {
	extractMessageId,
	isAlltracSender,
	parseMultipartFields,
} from "../sendgrid-inbound";
import { forwardAlert } from "../service/forward-alert.service";
import { createRequestLogger } from "../service/logging.service";
import Utility from "../utility";

type RequestWithRawBody = Request & { rawBody?: Buffer };

function getRequestBodyBuffer(req: RequestWithRawBody): Buffer | undefined {
	if (Buffer.isBuffer(req.rawBody)) {
		return req.rawBody;
	}
	if (Buffer.isBuffer(req.body)) {
		return req.body;
	}
	return undefined;
}

export const receiveMessage = async (req: Request, res: Response) => {
	const currentDateTime = Utility.getCurrentDate();
	const log = createRequestLogger(currentDateTime);
	const request = req as RequestWithRawBody;
	const contentType = req.get("content-type");

	log.info("Received SendGrid Inbound Parse request");

	if (!contentType) {
		log.info("Missing content-type");
		return res.status(400).send("Missing content-type");
	}

	const bodyBuffer = getRequestBodyBuffer(request);
	if (!bodyBuffer) {
		log.info("Missing multipart body buffer");
		return res.status(400).send("Missing body");
	}

	const fields = await parseMultipartFields(contentType, bodyBuffer);
	const { subject, from, headers } = fields;
	log.info({ subject, from }, "Parsed SendGrid fields");

	const allowNonAlltracSenders = Config.getAllowNonAlltracSenders();
	if (!allowNonAlltracSenders && !isAlltracSender(from)) {
		log.info({ from }, "Ignoring non-Alltrac sender");
		return res.status(204).send({});
	}

	if (!subject) {
		log.info("Ignoring email with missing subject");
		return res.status(204).send({});
	}

	const messageId = extractMessageId(headers);
	if (!messageId) {
		log.info("Ignoring email with missing Message-ID");
		return res.status(204).send({});
	}

	await forwardAlert(
		{
			id: messageId,
			body: subject,
			from: from ?? "",
		},
		log,
	);

	log.info("Completed function");
	return res.status(204).send({});
};

functions.http("receiveMessage", receiveMessage);
