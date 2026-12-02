export default class ApiError extends Error {
  constructor(status, message, data = null, options) {
    super(message, options);
    this.status = status;
    this.data = data;
  }
}
