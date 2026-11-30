const [left, right] = [input.left, input.right];
return left.map((item, i) => [item, right[i]]);
