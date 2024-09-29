import { formatErrorResponse, formatJSONResponse } from '@libs/api-gateway';
import { middyfy } from '@libs/lambda';
import schema from './schema';
import { update, UpdateProps } from './update';
import { Context } from 'aws-lambda';
import { connectDB } from '@libs/utilities/db';

let dbConn = null;
const DB_URI = process.env.DB_URI;

interface UpdateRequest {
    body: UpdateProps
}

const handler = async (event: UpdateRequest, context: Context) => {
  context.callbackWaitsForEmptyEventLoop = false;

  try{
    await connectDB(dbConn, DB_URI);
    return formatJSONResponse(await update(event['requestContext']['authorizer']['claims']['sub'], event.body));
  }
  catch (err) {
    console.log(err)
    return formatErrorResponse(err)
  }
};

export const main = middyfy(handler, schema);
