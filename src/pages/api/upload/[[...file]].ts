import { AttachmentStatus } from '@prisma/client';
import { FileStore } from '@tus/file-store';
import { Server } from '@tus/server';
import * as cookie from 'cookie';
import fs from 'fs';
import { fromMime } from 'human-filetypes';
import { filetypeinfo } from 'magic-bytes.js';
import mime from 'mime-types';
import type { NextApiRequest, NextApiResponse } from 'next';
import { getToken as nextAuthGetToken } from 'next-auth/jwt';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';

import { AttachmentKindSchema } from '@ad/src/models/entities/attachment';
import { nextAuthOptions } from '@ad/src/pages/api/auth/[...nextauth]';
import { prisma } from '@ad/src/prisma/client';
import { apiHandlerWrapper } from '@ad/src/utils/api';
import { attachmentKindList } from '@ad/src/utils/attachment';

// export const uploadSuccessHeaders = {
//   internalMetaId: 'X-Upload-Internal-Meta-Id',
//   internalMetaUrl: 'X-Upload-Internal-Meta-Url',
// };

export const config = {
  api: {
    // This will tell Next.js to not parse the body as tus requires
    // Implicitly it avoids having the default body size limit of 1MB (`bodyParser.sizeLimit`)
    bodyParser: false,
    // Disable compression for tus uploads - conflicts with srvx flat headers
    compress: false,
  },
};

const filesLocalDirectory = path.resolve(__dirname, './.files/');

// There is no `tus` datastore directly uploading to Postgres so we use the local filesystem as a buffer.
// This is totally fine since we don't manage big files (using S3 buckets would imply more cost of complexity and maintenance)
// Ref: https://github.com/tus/tus-node-server/issues/395
//
// We wrap the datastore `remove()` to make the termination (DELETE) idempotent: the DeleteHandler calls `store.remove()`
// BEFORE emitting POST_TERMINATE and answers 404 if the local file is missing. This happens in legitimate cases: a user
// cancels an upload while it is in progress, or removes a finished file from the list (the local file has already been
// deleted by `onUploadFinish` once the content is stored in the database). Without this wrapper the DELETE would answer
// 404, surfacing as an unhandled rejection on the frontend. With it, the removal never throws and the DELETE answers 204.
const tusDatastore = new FileStore({ directory: filesLocalDirectory });

const originalRemove = tusDatastore.remove.bind(tusDatastore);
tusDatastore.remove = async (id: string) => {
  try {
    await originalRemove(id);
  } catch (error) {
    // Expected when the local file is already gone (upload finished, deployment restart, concurrent DELETE...). Keep going
    // so the client always gets a 204.
    console.debug(`tus: local file for terminated upload ${id} already removed (${(error as Error).message})`);
  }
};

const tusServer = new Server({
  // relativeLocation?: boolean;
  // -
  // When deployed and since behind a proxy or load balacancer the original URL scheme is always empty, making Tus returning a `http` upload URL for an `https` initial visit (making the browser complaining)
  // So we tell Tus to look at headers provided by the provider like `X-Forwarded-Proto` to return the right scheme.
  // Ref: https://github.com/transloadit/uppy/issues/2304#issuecomment-638156373
  respectForwardedHeaders: true,
  path: '/api/upload',
  datastore: tusDatastore,
  namingFunction(req) {
    // We use an UUID instead of the default crypto hex string to be compatible with our database directly
    // (it's easier for the frontend to manipulate the URL directly while keeping the same UUID before/during/after the upload)
    return uuidv4();
  },
  async onUploadCreate(req, upload) {
    // TODO: in case the upload comes from the backend, we should add an authentication check with a custom JWT...

    console.debug('checking pre-create authorization to upload');

    // This function must only be called for "pre-create" hook
    if (req.method !== 'POST') {
      throw { status_code: 500, body: `checking the pre-create hook must be done only at start` };
    }

    // Detect which kind of file is submitted
    // If not a defined one, return error
    const attachmentKindString = upload.metadata?.kind;
    if (!attachmentKindString || attachmentKindString === '') {
      throw { status_code: 500, body: `upload kind metadata must be provided` };
    }

    const attachmentKind = attachmentKindList[attachmentKindString];
    if (!attachmentKind) {
      throw { status_code: 500, body: `upload kind provided does not exist` };
    }

    //
    // The following checks document kind settings
    //

    // Check the size
    if (!upload.size) {
      throw { status_code: 500, body: `internal error` };
    } else if (attachmentKind.maxSize > 0 && attachmentKind.maxSize < upload.size) {
      throw { status_code: 500, body: `the file size is over allowed limit` };
    }

    // Check the file type
    // IMPORTANT: that's just informative since provided by the frontend, a content check must be done after the upload is completed
    const potentialFileType = upload.metadata?.type;
    if (!potentialFileType || potentialFileType == '') {
      throw { status_code: 500, body: `upload file type metadata must be provided` };
    }

    const typeFound = attachmentKind.allowedFileTypes.find((fileType) => {
      return fromMime(potentialFileType) === fileType;
    });
    if (!typeFound) {
      throw { status_code: 500, body: `the file type is not allowed` };
    }

    // Check if the user must be authenticated
    if (attachmentKind.requiresAuthToUpload) {
      // Despite missing properties in the Tus request type it should work
      // since they both are based on the underlying "http" module `IncomingMessage` type
      const nextjsReq = req as unknown as NextApiRequest;

      // Still, Tus does not parse cookies from headers to set them as separate property, so we simulate it so "next-auth" can analyze them
      const cookiesHeader = req.headers.get('cookie');
      if (cookiesHeader) {
        nextjsReq.cookies = cookie.parseCookie(cookiesHeader);
      }

      const token = await nextAuthGetToken({ req: nextjsReq, secret: nextAuthOptions.secret });

      if (!token) {
        throw { status_code: 401, body: `you don't have the rights to upload this kind of file` };
      }
    }

    console.debug('upload authorization granted');

    return {
      metadata: upload.metadata,
    };
  },
  async onUploadFinish(req, upload) {
    // TODO: an error in this block responds a 500 HTTP code but Uppy on the frontend still triggers `upload-successs`

    // Mime type check could just use a partial buffer for the file but in all cases uploading to the database cannot be streamed...
    // so we read the file fully
    const attachmentPath = path.resolve(filesLocalDirectory, upload.id);
    const attachmentContent = fs.readFileSync(attachmentPath);

    // Check the file format (bytes) matches the initial mime type
    const types = filetypeinfo(attachmentContent);
    const foundMatchingType = types.find((type) => {
      return type.mime === upload.metadata?.type;
    });

    if (!foundMatchingType) {
      // The file content cannot bring information (it's always the case with CSV files for example)
      // so we rely on a basic local file analysis to give this information, and if not we consider it as valid
      // (there should not be a risk since when serving the file we force as `Content-Type` the one originally allowed)
      const mimeLookup = mime.lookup(attachmentPath); // Returns false if no matching at all

      if (mimeLookup !== upload.metadata?.type && mimeLookup !== false) {
        return { status_code: 500, body: `the file format does not match the announced MIME type` };
      }
    }

    const attachmentKind = AttachmentKindSchema.parse(upload.metadata?.kind);

    // [IMPORTANT]
    // There is no way to customize the `res` payload, and when setting headers... they cannot be retrieved from Uppy handlers
    // on the frontend. So we decided to use the `tus` generated ID to be used into the database...
    // Also the frontend won't be able to generate the file URL in case this one is protected by a JWT, it will have to use the local path he used until it refreshes the page with data from the API

    // Once uploaded locally we move the file to the database
    const attachment = await prisma.attachment.create({
      data: {
        id: upload.id, // Read above for more information
        kind: attachmentKind,
        contentType: upload.metadata?.type as string,
        value: attachmentContent,
        size: upload.offset,
        name: upload.metadata?.name || '',
        status: AttachmentStatus.PENDING_UPLOAD,
      },
    });

    // // `tus` is not designed so we can modify the payload... otherwise we end with: "Cannot set headers after they are sent to the client"
    // // so we inform the frontend of internal meta through headers
    // res.setHeader(uploadSuccessHeaders.internalMetaId, attachment.id);
    // res.setHeader(uploadSuccessHeaders.internalMetaUrl, `https://TODO.com/${attachment.id}?mysecret=1111`);

    // If uploaded to the database we remove the file locally for security purpose (the upload is complete, the file
    // content now lives in the database and will be served from there).
    // Notes:
    // - files not finished will be erased/lost at the next deployment (the risk is mitigated to be read on disk since incomplete files)
    // - files in the database not submitted through a business form will be removed thanks to a cron job
    // - if the frontend later removes this file from the list, the DELETE (termination) will hit a missing local file:
    //   the datastore wrapper below makes this deletion idempotent so the server answers 204 instead of 404, and the
    //   frontend never sees "tus: unexpected response while terminating upload"
    fs.unlink(attachmentPath, () => {});

    return {};
  },
});

export function handler(req: NextApiRequest, res: NextApiResponse) {
  // srvx (l'adaptateur de @tus/server) passe un tableau plat ['k1','v1','k2','v2']
  // au writeHead, mais le middleware compression de Next.js l'interprète comme
  // un tableau de paires → setHeader('*', undefined) → ERR_HTTP_INVALID_HEADER_VALUE.
  // On convertit le tableau plat en objet pour compatibilité.
  const originalWriteHead = res.writeHead.bind(res);
  res.writeHead = ((status: number, statusTextOrHeaders?: any, maybeHeaders?: any) => {
    let statusText: string | undefined;
    let headers: any;
    if (typeof statusTextOrHeaders === 'string') {
      statusText = statusTextOrHeaders;
      headers = maybeHeaders;
    } else {
      headers = statusTextOrHeaders;
    }
    if (Array.isArray(headers) && typeof headers[0] === 'string') {
      const obj: Record<string, string> = {};
      for (let i = 0; i < headers.length; i += 2) {
        obj[headers[i]] = headers[i + 1];
      }
      headers = obj;
    }
    if (statusText !== undefined) return originalWriteHead(status, statusText, headers);
    return originalWriteHead(status, headers);
  }) as typeof res.writeHead;

  return tusServer.handle(req, res);
}

export default apiHandlerWrapper(handler);
