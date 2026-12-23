/** A broker request refused: a position too large, an undeclared broker, a container that does not hold the lock, or a pass that did not settle in time. */
export class BrokerRequestError extends Error {
  constructor(public status: 400 | 404 | 409 | 504, message: string) {
    super(message);
    this.name = 'BrokerRequestError';
  }
}
