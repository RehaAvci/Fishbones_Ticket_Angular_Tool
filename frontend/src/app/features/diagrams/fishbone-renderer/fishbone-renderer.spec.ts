import { ComponentFixture, TestBed } from '@angular/core/testing';

import { FishboneRenderer } from './fishbone-renderer';

describe('FishboneRenderer', () => {
  let component: FishboneRenderer;
  let fixture: ComponentFixture<FishboneRenderer>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [FishboneRenderer]
    })
    .compileComponents();

    fixture = TestBed.createComponent(FishboneRenderer);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
