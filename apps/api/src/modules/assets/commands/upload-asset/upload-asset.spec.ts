import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import {
	serializerCompiler,
	validatorCompiler,
} from 'fastify-type-provider-zod';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import errorHandlerPlugin from '@/server/plugins/error-handler';
import uploadAssetRoute from './upload-asset.route';

const BOUNDARY = '----requil-test-boundary';
const MAX_FILE_SIZE = 10 * 1024 * 1024;
const WORKSPACE_ID = '11111111-1111-4111-8111-111111111111';
const URL = `/workspace/${WORKSPACE_ID}/asset`;

type UploadAction = {
	payload: {
		workspaceId: string;
		type: string;
		alt?: string;
		file: { filename: string; mimetype: string; buffer: Buffer };
	};
	meta: { userId?: string };
};

type MultipartPart =
	| { name: string; value: string }
	| { name: string; filename: string; contentType: string; content: Buffer };

const buildMultipartBody = (parts: MultipartPart[]) =>
	Buffer.concat([
		...parts.map((part) => {
			const disposition =
				'filename' in part
					? `Content-Disposition: form-data; name="${part.name}"; filename="${part.filename}"\r\nContent-Type: ${part.contentType}\r\n\r\n`
					: `Content-Disposition: form-data; name="${part.name}"\r\n\r\n`;
			const content =
				'filename' in part ? part.content : Buffer.from(part.value);
			return Buffer.concat([
				Buffer.from(`--${BOUNDARY}\r\n${disposition}`),
				content,
				Buffer.from('\r\n'),
			]);
		}),
		Buffer.from(`--${BOUNDARY}--\r\n`),
	]);

const multipartHeaders = {
	'content-type': `multipart/form-data; boundary=${BOUNDARY}`,
};

describe('upload asset route', () => {
	let app: FastifyInstance;
	let commandBus: { execute: ReturnType<typeof vi.fn> };

	beforeEach(async () => {
		commandBus = { execute: vi.fn() };

		app = Fastify();
		app.setValidatorCompiler(validatorCompiler);
		app.setSerializerCompiler(serializerCompiler);
		await app.register(errorHandlerPlugin);

		app.decorateRequest('supabaseUser', undefined);
		app.decorate('commandBus', commandBus as never);
		app.decorate('authenticate', async (request: FastifyRequest) => {
			request.supabaseUser = { id: 'user-1', email: 'user@example.com' };
		});

		await app.register(uploadAssetRoute);
		await app.ready();
	});

	afterEach(async () => {
		await app.close();
	});

	it('should dispatch the upload command with workspaceId, type and file', async () => {
		const content = Buffer.from('fake-png-bytes');
		const uploadResult = {
			id: '22222222-2222-4222-8222-222222222222',
			workspaceId: WORKSPACE_ID,
			type: 'image',
			status: 'ready',
			filename: 'logo.png',
			originalFilename: 'logo.png',
			mimeType: 'image/png',
			sizeBytes: content.length,
			storagePath: 'assets/logo.png',
			publicUrl: null,
			width: null,
			height: null,
			alt: 'Logo',
			uploadedBy: '33333333-3333-4333-8333-333333333333',
			createdAt: '2026-01-01T00:00:00.000Z',
			updatedAt: '2026-01-01T00:00:00.000Z',
		};
		commandBus.execute.mockResolvedValue(uploadResult);

		const response = await app.inject({
			method: 'POST',
			url: URL,
			headers: multipartHeaders,
			payload: buildMultipartBody([
				{ name: 'workspaceId', value: WORKSPACE_ID },
				{ name: 'type', value: 'image' },
				{ name: 'alt', value: 'Logo' },
				{
					name: 'file',
					filename: 'logo.png',
					contentType: 'image/png',
					content,
				},
			]),
		});

		expect(response.statusCode).toBe(201);
		expect(commandBus.execute).toHaveBeenCalledTimes(1);
		const [action] = commandBus.execute.mock.calls[0] as [UploadAction];
		expect(action.payload).toMatchObject({
			workspaceId: WORKSPACE_ID,
			type: 'image',
			alt: 'Logo',
			file: { filename: 'logo.png', mimetype: 'image/png' },
		});
		expect(action.payload.file.buffer.equals(content)).toBe(true);
		expect(action.meta).toEqual({ userId: 'user-1' });
	});

	it('should return validation error when file is missing', async () => {
		const response = await app.inject({
			method: 'POST',
			url: URL,
			headers: multipartHeaders,
			payload: buildMultipartBody([
				{ name: 'workspaceId', value: WORKSPACE_ID },
				{ name: 'type', value: 'image' },
			]),
		});

		expect(response.statusCode).toBe(400);
		expect(response.json()).toMatchObject({
			success: false,
			error: { message: 'File is required' },
		});
		expect(commandBus.execute).not.toHaveBeenCalled();
	});

	it('should return 413 when file exceeds the size limit', async () => {
		const response = await app.inject({
			method: 'POST',
			url: URL,
			headers: multipartHeaders,
			payload: buildMultipartBody([
				{ name: 'workspaceId', value: WORKSPACE_ID },
				{ name: 'type', value: 'image' },
				{
					name: 'file',
					filename: 'big.png',
					contentType: 'image/png',
					content: Buffer.alloc(MAX_FILE_SIZE + 1024),
				},
			]),
		});

		expect(response.statusCode).toBe(413);
		expect(commandBus.execute).not.toHaveBeenCalled();
	});
});
