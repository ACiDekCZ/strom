import { describe, expect, it } from 'vitest';
import { shadowRings, softShadow } from '../card-picture.js';

describe('the shadows of a card read for its picture', () => {
    it('the soft one that falls down; never a ring nor one inside', () => {
        expect(softShadow('rgba(60, 50, 30, 0.08) 0px 1px 3px 0px')).toEqual({ color: 'rgba(60, 50, 30, 0.08)', down: 1, blur: 3 });
        expect(softShadow('rgb(1, 2, 3) 0px 0px 0px 3px, rgba(0, 0, 0, 0.35) 0px 1px 3px 0px')).toEqual({ color: 'rgba(0, 0, 0, 0.35)', down: 1, blur: 3 });
        expect(softShadow('rgb(1, 2, 3) 0px 0px 0px 3px')).toBeNull();
        expect(softShadow('rgb(1, 2, 3) 0px 1px 3px 0px inset')).toBeNull();
        expect(softShadow('none')).toBeNull();
    });

    it('the sharp rings, the widest first', () => {
        expect(shadowRings('rgb(1, 2, 3) 0px 0px 0px 2px, rgb(4, 5, 6) 0px 0px 0px 4px, rgba(0, 0, 0, 0.35) 0px 1px 3px 0px'))
            .toEqual([{ color: 'rgb(4, 5, 6)', width: 4 }, { color: 'rgb(1, 2, 3)', width: 2 }]);
    });
});
