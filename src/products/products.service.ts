import { BadRequestException, Injectable, InternalServerErrorException, Logger, NotFoundException } from '@nestjs/common';
import { CreateProductDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { InjectRepository } from '@nestjs/typeorm';
import { Product } from './entities/product.entity';
import { DataSource, Repository } from 'typeorm';
import { PaginationDto } from '../common/dtos/pagination.dto';
import { validate as isUUID } from 'uuid';
import { ProductImage } from './entities/product-image.entity';

@Injectable()
export class ProductsService {
  
  private readonly logger = new Logger('ProductsService');

  constructor(
    @InjectRepository(Product)
    private readonly productRepository: Repository<Product>,
    @InjectRepository(ProductImage)
    private readonly productImageRepository: Repository<ProductImage>,

    private readonly dataSource:DataSource,
  ) {}

  
  async create(createProductDto: CreateProductDto) {
    try {

      const { images=[] , ...productDetails } = createProductDto;
      
      //crea el producto y de una vez las imagenes que le pertenecen
      const product = this.productRepository.create(
        {...productDetails, 
          images: images.map(image => this.productImageRepository.create({ url: image }))
        });
      await this.productRepository.save(product);
      return {...product ,  images  };


    } catch (error) {
      this.handleDBExceptions(error);
    }

  }

  
  async findAll(paginationDto: PaginationDto) {

    const { limit = 10, offset = 0 } = paginationDto;
    const products = await this.productRepository.find({
      take: limit,
      skip: offset,
      //TODO: relations
      relations: { images: true }
    });

    return products.map( product => ({
      ...product,
      images: product.images.map( img => img.url )
    }));

  }

  async findOne(term: string) {

    let product: Product;

    if(isUUID(term)) {
      product = await this.productRepository.findOneBy({ id: term });
    }else{
      //product = await this.productRepository.findOneBy({ slug: term });
      const queryBuilder = this.productRepository.createQueryBuilder('product');
      product = await queryBuilder.where('title = :title or slug = :slug', {
        title: term,
        slug: term
      }).leftJoinAndSelect('product.images', 'images').getOne();
    }

    if (!product)
      throw new NotFoundException(`Product with id ${term} not found`); 
    return product;
  }

  async findOnePlain(term: string) {  
    const { images = [], ...product } = await this.findOne(term);
    return {
      ...product,
      images: images.map( img => img.url )
    };
  } 

  async update(id: string, updateProductDto: UpdateProductDto) {

    const { images, ...toUpdate } = updateProductDto;




    const product = await this.productRepository.preload({
      id,
      ...toUpdate,
    });
    console.log(product);
    if (!product) throw new NotFoundException(`Product with id ${id} not found`);

    //Create query rummer
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction()


    try {

        //si vienen imagenes , borrar las anteriores y grabar las nuevas
        if(images){
          await queryRunner.manager.delete(ProductImage, { product: {id: id}});
          product.images = images.map(image=>this.productImageRepository.create({url:image}))
        }


        await queryRunner.manager.save(product)

        //commit de la transaccion
        await queryRunner.commitTransaction();
        //SE LIBERAN RECURSOS Y NO SE VUELVE A UTILIZAR LA TRANSACCION
        await queryRunner.release();

        //await this.productRepository.save(product);
        //return product;
        return this.findOnePlain(id)
    } catch (error) {

      //si hubo errores en la transaccion, hacer rollback
      await queryRunner.rollbackTransaction();
      await queryRunner.release();
      this.handleDBExceptions(error);
    }

  }

  async remove(id: string) {
    const product = await this.findOne( id );
    await this.productRepository.remove( product );
    
  }


  private  handleDBExceptions(error: any) {
      //console.log(error);
      if(error.code === '23505')
        throw new BadRequestException('Product with given title or slug already exists');
      this.logger.error('Error creating product', error);
      
      throw new InternalServerErrorException('Failed to create product');
  }


  async deleteAllProducts(){
    const query = this.productRepository.createQueryBuilder('product');
    try{
      return await query.
          delete().
          where({

          }).execute();
    }catch(error){
      this.handleDBExceptions(error)
    }
  }
} 
