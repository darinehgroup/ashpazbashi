/** Why the kitchen does not do something; the message is Persian and meant for the user. */
export class Refusal extends Error {
  code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}
