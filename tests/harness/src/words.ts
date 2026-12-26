const words = (text: string) =>
  text
    .toLowerCase()
    .split(/[^\p{L}\p{N}']+/u)
    .filter((word) => word !== "");

export const errorRate = (expected: string, heard: string) => {
  const want = words(expected);
  const got = words(heard);
  let previous = Array.from({ length: got.length + 1 }, (_, i) => i);
  want.forEach((word, row) => {
    const current = [row + 1];
    got.forEach((candidate, column) => {
      current.push(
        Math.min(
          previous[column]! + (word === candidate ? 0 : 1),
          previous[column + 1]! + 1,
          current[column]! + 1,
        ),
      );
    });
    previous = current;
  });
  return previous[got.length]! / Math.max(want.length, 1);
};
