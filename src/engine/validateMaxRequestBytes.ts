// Throws a RangeError if the value is set and is not a positive integer.
export function validateMaxRequestBytes(value: number | null | undefined): void {
    if (value != null && !(Number.isInteger(value) && value > 0)) {
        throw new RangeError('maxRequestBytes must be a positive integer');
    }
}
