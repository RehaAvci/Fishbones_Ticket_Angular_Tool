import { TestBed } from '@angular/core/testing';

import { Diagrams } from './diagrams';

describe('Diagrams', () => {
  let service: Diagrams;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(Diagrams);
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });
});
