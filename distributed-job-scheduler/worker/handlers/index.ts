import { workerHandlerRegistry } from '../registry.js';
import { emailHandler } from './email.handler.js';
import { reportHandler } from './report.handler.js';
import { imageHandler } from './image.handler.js';
import { dataHandler } from './data.handler.js';
import { httpHandler } from './http.handler.js';
import { testSuccessHandler } from './test-success.handler.js';
import { testFailureHandler } from './test-failure.handler.js';
import { sleepHandler } from './sleep.handler.js';

export function registerAllHandlers(): void {
  workerHandlerRegistry.register('EMAIL', emailHandler);
  workerHandlerRegistry.register('REPORT', reportHandler);
  workerHandlerRegistry.register('IMAGE_PROCESSING', imageHandler);
  workerHandlerRegistry.register('DATA_PROCESSING', dataHandler);
  workerHandlerRegistry.register('HTTP_REQUEST', httpHandler);
  workerHandlerRegistry.register('TEST_SUCCESS', testSuccessHandler);
  workerHandlerRegistry.register('TEST_FAILURE', testFailureHandler);
  workerHandlerRegistry.register('SLEEP', sleepHandler);
}

export {
  emailHandler,
  reportHandler,
  imageHandler,
  dataHandler,
  httpHandler,
  testSuccessHandler,
  testFailureHandler,
  sleepHandler,
};
